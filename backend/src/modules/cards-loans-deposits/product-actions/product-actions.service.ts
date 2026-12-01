import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, Prisma, ProductAction, ProductActionKind } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { Registry } from '../../banking/common/registries';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { BankingRuleError } from '../../banking/common/rule-error';
import { OtpService } from '../../banking/payments/otp.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { ConfirmBody, PRODUCT_ACTION_HANDLERS, ProductActionHandler } from './product-action-handlers';

export interface ProductActionCreated {
  actionId: string;
  status: 'AWAITING_OTP';
  otpExpiresAt: string;
  devOtp: string;
}

export interface ProductActionResponse {
  actionId: string;
  kind: ProductActionKind;
  status: 'DONE' | 'FAILED';
  failureCode: string | null;
  result: Record<string, unknown> | null;
}

/** TD §4.2: the per-customer advisory lock (prefix keeps it apart from Module 02's lock). */
export const lockCustomer = (tx: Prisma.TransactionClient, customerId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`m03:${customerId}`}))`;

/**
 * ProductAction create / confirm / resend (TD §4.3). Confirm is exactly-once:
 * row lock → AWAITING_OTP re-check → OTP → handler re-validation + post →
 * DONE, all in one transaction; DONE/FAILED actions return their stored
 * response without an OTP check.
 */
@Injectable()
export class ProductActionsService {
  private readonly logger = new Logger(ProductActionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly customerStatus: CustomerStatusService,
    @Inject(PRODUCT_ACTION_HANDLERS) private readonly handlers: Registry<ProductActionHandler>,
  ) {}

  private handler(kind: ProductActionKind): ProductActionHandler {
    const h = this.handlers.list().find((x) => x.kind === kind);
    if (!h) throw new Error(`No ProductActionHandler registered for ${kind}`);
    return h;
  }

  /** Step 1. Callers validate the request first and wrap this in IdempotencyService. */
  async create(
    customerId: string,
    kind: ProductActionKind,
    targetId: string | null,
    payload: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<ProductActionCreated> {
    this.handler(kind); // fail fast if nothing can confirm it
    await this.statusGuard(kind, customerId); // TD §6.4
    const action = await this.prisma.productAction.create({
      data: { customerId, kind, targetId, payload: payload as Prisma.InputJsonValue, idempotencyKey, createdAt: this.clock.now() },
    });
    const otp = await this.otp.issue(customerId, 'PRODUCT_ACTION', action.id);
    return { actionId: action.id, status: 'AWAITING_OTP', otpExpiresAt: otp.otpExpiresAt.toISOString(), devOtp: otp.devOtp };
  }

  private stored(a: ProductAction): ProductActionResponse {
    return {
      actionId: a.id,
      kind: a.kind,
      status: a.status === 'DONE' ? 'DONE' : 'FAILED',
      failureCode: a.failureCode,
      result: (a.resultJson as Record<string, unknown> | null) ?? null,
    };
  }

  /** TD §6.4: which customer status each kind needs. PIN change needs none. */
  private statusGuard(kind: ProductActionKind, customerId: string, tx?: Prisma.TransactionClient) {
    switch (kind) {
      case 'DEPOSIT_OPEN':
      case 'LOAN_PREAPPROVED':
        return this.customerStatus.assertActive(customerId, tx);
      case 'LOAN_FORECLOSE':
        return this.customerStatus.assertCanDebit(customerId, tx);
      case 'DEPOSIT_PREMATURE':
        return this.customerStatus.assertCanCredit(customerId, tx);
      default:
        return undefined;
    }
  }

  async confirm(customerId: string, actionId: string, body: ConfirmBody): Promise<ProductActionResponse> {
    const action = await this.prisma.productAction.findFirst({ where: { id: actionId, customerId } });
    if (!action) throw new NotFoundException('Action not found.');
    if (action.status !== 'AWAITING_OTP') return this.stored(action);
    const h = this.handler(action.kind);
    h.preValidate?.(action, body);

    let otpFailed = false;
    let result: Record<string, unknown> | null = null;
    let finished: ProductAction | null = null;
    try {
      finished = await this.prisma.$transaction(
        async (tx) => {
          if (h.customerLock) await lockCustomer(tx, customerId);
          await tx.$queryRaw`SELECT id FROM product_actions WHERE id = ${actionId} FOR UPDATE`;
          const fresh = await tx.productAction.findUniqueOrThrow({ where: { id: actionId } });
          if (fresh.status !== 'AWAITING_OTP') return fresh;
          const check = await this.otp.verify(actionId, body.otp);
          if (!check.ok) {
            if (check.exhausted) {
              otpFailed = true;
              const failedAction = await tx.productAction.update({
                where: { id: actionId },
                data: { status: 'FAILED', failureCode: 'OTP_FAILED', completedAt: this.clock.now() },
              });
              // ADR-0037: the FAILED transition commits here, so its audit row does too.
              await this.audit.write(
                { customerId, actorType: ActorType.CUSTOMER, actorId: customerId, action: 'PRODUCT_ACTION_OTP_FAILED', metadata: { actionId, kind: action.kind } },
                tx,
              );
              return failedAction;
            }
            throw new BankingRuleError('OTP_INVALID', 'That code isn’t right.', { attemptsLeft: check.attemptsLeft });
          }
          await this.statusGuard(action.kind, customerId, tx); // re-checked under the customer lock
          result = await h.execute(tx, fresh, body);
          await h.auditInTx?.(tx, fresh, result);
          return tx.productAction.update({
            where: { id: actionId },
            data: { status: 'DONE', resultJson: result as Prisma.InputJsonValue, completedAt: this.clock.now() },
          });
        },
        { timeout: 30_000 },
      );
    } catch (e) {
      if (!(e instanceof BankingRuleError) || ['OTP_INVALID', 'OTP_EXPIRED'].includes(e.code)) throw e;
      // Rule failure at re-validation or post: the tx rolled back; record it in its own guarded write.
      await this.prisma.productAction.updateMany({
        where: { id: actionId, status: 'AWAITING_OTP' },
        data: { status: 'FAILED', failureCode: e.code, completedAt: this.clock.now() },
      });
      const failed = await this.prisma.productAction.findUniqueOrThrow({ where: { id: actionId } });
      if (failed.failureCode === e.code && failed.status === 'FAILED') {
        // ADR-0037 §3: the business tx rolled back, so this row is legitimately written outside it.
        try {
          await this.audit.write({
            customerId,
            actorType: ActorType.CUSTOMER,
            actorId: customerId,
            action: 'PRODUCT_ACTION_FAILED',
            metadata: { actionId, kind: action.kind, failureCode: e.code },
          });
        } catch (err) {
          this.logger.error(`PRODUCT_ACTION_FAILED audit write failed for ${actionId}`, err as Error);
        }
      }
      return this.stored(failed);
    }

    if (!otpFailed && result && h.afterDone) {
      try {
        await h.afterDone(finished!, result);
      } catch (err) {
        this.logger.error(`afterDone failed for ${action.kind} ${actionId}`, err as Error);
      }
    }
    return this.stored(finished!);
  }

  async resend(customerId: string, actionId: string) {
    const action = await this.prisma.productAction.findFirst({ where: { id: actionId, customerId } });
    if (!action) throw new NotFoundException('Action not found.');
    if (action.status !== 'AWAITING_OTP') throw new BankingRuleError('INVALID_STATE', 'This action is already finished.');
    const otp = await this.otp.issue(customerId, 'PRODUCT_ACTION', action.id);
    return { otpExpiresAt: otp.otpExpiresAt.toISOString(), devOtp: otp.devOtp };
  }
}
