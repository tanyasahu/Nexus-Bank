import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isKeycloakMode } from '../auth/identity-config';
import { KeycloakTokens } from '../auth/keycloak.client';
import { KeycloakService } from '../auth/keycloak.service';
import { SaveDraftDto } from './dto/save-draft.dto';
import { SubmitRegistrationDto } from './dto/submit-registration.dto';

/**
 * Registration draft create/update + final submit.
 *
 * Per ADR-0006: draft progress is persisted after each completed step
 * (not every keystroke), and email/mobile uniqueness is enforced with a
 * generic, non-leaky error message to avoid account enumeration.
 *
 * Per ADR-0001: submit() creates both the AuthIdentity (via
 * KeycloakService, stubbed) and the Customer row in the same step, linked
 * 1:1 by authIdentityId. Customer starts fully NOT activated regardless of
 * draft progress (business-requirements.md §5.5).
 */
@Injectable()
export class RegistrationService {
  private readonly logger = new Logger('RegistrationService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly keycloak: KeycloakService,
  ) {}

  private hash(password: string): string {
    // SIMULATED credential storage for Phase 1 — see auth.service.ts.
    return crypto.createHash('sha256').update(password).digest('hex');
  }

  private async assertUnique(email: string, mobile: string, excludeCustomerId?: string) {
    const existing = await this.prisma.customer.findFirst({
      where: {
        AND: [
          { OR: [{ email }, { mobile }] },
          excludeCustomerId ? { id: { not: excludeCustomerId } } : {},
        ],
      },
    });
    if (existing) {
      // Deliberately generic — ADR-0006 §2: must not reveal which of
      // email/mobile is the clash, to avoid account enumeration.
      throw new BadRequestException('This email or mobile number is already in use.');
    }
  }

  /** Create or update a draft registration keyed by email+mobile. */
  async saveDraft(dto: SaveDraftDto) {
    const existingDraft = await this.prisma.customer.findFirst({
      // Only a genuine unfinished draft may be resumed. A completed customer
      // with this email+mobile must fall through to assertUnique (400);
      // matching them here let anyone overwrite their password (takeover).
      where: { email: dto.email, mobile: dto.mobile, registrationStep: { not: null } },
    });

    if (existingDraft) {
      return this.prisma.customer.update({
        where: { id: existingDraft.id },
        data: {
          firstName: dto.firstName ?? existingDraft.firstName,
          lastName: dto.lastName ?? existingDraft.lastName,
          registrationStep: dto.step,
        },
      });
    }

    await this.assertUnique(dto.email, dto.mobile);

    // A bare draft has no AuthIdentity and no password yet — created with
    // placeholder values that submit() must fill in before registration
    // is considered complete (registrationStep stays non-null until then).
    return this.prisma.customer.create({
      data: {
        authIdentityId: `draft-${crypto.randomUUID()}`,
        email: dto.email,
        mobile: dto.mobile,
        firstName: dto.firstName ?? '',
        lastName: dto.lastName ?? '',
        registrationStep: dto.step,
      },
    });
  }

  /** Finalize a registration: creates/confirms AuthIdentity + Customer. */
  async submit(dto: SubmitRegistrationDto) {
    if (!dto.consentAccepted) {
      throw new BadRequestException('Consent is required to complete registration.');
    }

    const existingDraft = await this.prisma.customer.findFirst({
      // Only a genuine unfinished draft may be resumed. A completed customer
      // with this email+mobile must fall through to assertUnique (400);
      // matching them here let anyone overwrite their password (takeover).
      where: { email: dto.email, mobile: dto.mobile, registrationStep: { not: null } },
    });

    await this.assertUnique(dto.email, dto.mobile, existingDraft?.id);

    const keycloakMode = isKeycloakMode();
    const authIdentityId = await this.keycloak.createIdentity(dto.email, dto.mobile, dto.password, {
      firstName: dto.firstName,
      lastName: dto.lastName,
    });
    // Keycloak mode: Keycloak holds the password; we store none (TD §4.1).
    const passwordHash = keycloakMode ? null : this.hash(dto.password);

    const customer = await this.saveSubmitted(dto, existingDraft?.id, authIdentityId, passwordHash).catch(async (e: unknown) => {
      // Don't leave an orphan Keycloak user behind (best effort).
      if (keycloakMode) await this.keycloak.keycloak.client.deleteUser(authIdentityId).catch(() => undefined);
      throw e;
    });

    await this.audit.write({
      customerId: customer.id,
      actorType: ActorType.CUSTOMER,
      actorId: customer.id,
      action: 'REGISTRATION_SUBMITTED',
    });

    return customer;
  }

  /**
   * Keycloak mode: tokens for the new customer's session cookies (TD §4.1
   * step 3). A sign-in failure here is logged and returns null: the customer
   * is registered and can sign in normally.
   */
  async openKeycloakSession(email: string, password: string): Promise<KeycloakTokens | null> {
    try {
      return await this.keycloak.keycloak.signIn(email, password);
    } catch (e) {
      this.logger.warn(`Post-registration sign-in failed: ${e instanceof Error ? e.message : 'unexpected error'}`);
      return null;
    }
  }

  private async saveSubmitted(dto: SubmitRegistrationDto, draftId: string | undefined, authIdentityId: string, passwordHash: string | null) {
    return draftId
      ? await this.prisma.customer.update({
          where: { id: draftId },
          data: {
            firstName: dto.firstName,
            lastName: dto.lastName,
            authIdentityId,
            passwordHash,
            registrationStep: null,
          },
        })
      : await this.prisma.customer.create({
          data: {
            authIdentityId,
            email: dto.email,
            mobile: dto.mobile,
            firstName: dto.firstName,
            lastName: dto.lastName,
            passwordHash,
            registrationStep: null,
          },
        });
  }
}
