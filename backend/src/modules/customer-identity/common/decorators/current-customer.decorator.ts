import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';

/**
 * Extracts the authenticated customer id set by SessionMiddleware.
 * Throws 401 if no session cookie was present — routes using this never
 * accept a client-supplied customerId instead (that would let any caller
 * impersonate any customer).
 */
export const CurrentCustomer = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest();
  const customerId: string | undefined = req.customerId;
  if (!customerId) {
    throw new UnauthorizedException('Not signed in.');
  }
  return customerId;
});
