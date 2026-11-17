import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export function requireIdempotencyKey(key: string | undefined): string {
  if (!key || !/^[A-Za-z0-9:_-]{8,100}$/.test(key)) {
    throw new BadRequestException('An Idempotency-Key header (8–100 characters) is required for this request.');
  }
  return key;
}

/**
 * Replays the stored response for a repeated (customer, key, route) instead of
 * running the action again (ADR-0014). Payments and schedules use their own
 * unique keys; this covers other create-style requests (e.g. opening accounts).
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(customerId: string, key: string, route: string, action: () => Promise<T>): Promise<T> {
    // The advisory lock serializes concurrent duplicates (double click) until
    // the first one has stored its response.
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${customerId}:${route}:${key}`}))`;
        const prior = await tx.idempotencyRecord.findUnique({ where: { customerId_key_route: { customerId, key, route } } });
        if (prior) return prior.responseJson as T;
        const result = await action();
        await tx.idempotencyRecord.create({
          data: { customerId, key, route, responseJson: result as unknown as Prisma.InputJsonValue },
        });
        return result;
      },
      { timeout: 30_000 },
    );
  }
}
