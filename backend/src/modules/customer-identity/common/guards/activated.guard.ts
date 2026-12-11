import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';

/**
 * Blocks banking-feature routes for customers whose `activated` flag is
 * false (ADR-0003). Reads the persisted column only — never recomputes
 * inline — so this check is O(1) and cannot drift from the stored value
 * between an activation write and a subsequent guard check
 * (technical-design.md §3).
 *
 * Reads only `req.customerId`, set by SessionMiddleware (sandbox cookie, or a
 * verified Keycloak token in keycloak mode — ADR-0040).
 */
@Injectable()
export class ActivatedGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    // Only the session middleware's value: the old x-customer-id header fallback let
    // any caller act as any customer and is removed in all modes (ADR-0040 §5).
    const customerId: string | undefined = req.customerId;

    if (!customerId) {
      throw new ForbiddenException('No authenticated customer on request.');
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { activated: true, status: true },
    });

    // ADR-0029: a closed customer is refused everywhere with one plain code (TD §6.4).
    if (customer?.status === 'CLOSED') {
      throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'ACCOUNT_CLOSED', message: 'This account is closed.' });
    }

    if (!customer || !customer.activated) {
      // Same message as before; `code` added for clients that branch on it (mobile app, TD-08 §5).
      throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'NOT_ACTIVATED', message: 'Account is not activated; banking features are unavailable.' });
    }

    return true;
  }
}
