import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../prisma/prisma.service';

/**
 * Blocks banking-feature routes for customers whose `activated` flag is
 * false (ADR-0003). Reads the persisted column only — never recomputes
 * inline — so this check is O(1) and cannot drift from the stored value
 * between an activation write and a subsequent guard check
 * (technical-design.md §3).
 *
 * Expects the request to already carry an authenticated customer id, e.g.
 * `req.customerId`, populated by an upstream auth middleware/guard. Phase 1
 * note: real session/JWT wiring against Keycloak is out of scope for this
 * pass — see auth/keycloak.service.ts.
 */
@Injectable()
export class ActivatedGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const customerId: string | undefined = req.customerId ?? req.headers['x-customer-id'];

    if (!customerId) {
      throw new ForbiddenException('No authenticated customer on request.');
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { activated: true },
    });

    if (!customer || !customer.activated) {
      throw new ForbiddenException('Account is not activated; banking features are unavailable.');
    }

    return true;
  }
}
