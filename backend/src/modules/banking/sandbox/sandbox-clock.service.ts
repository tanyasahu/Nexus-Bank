import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * All banking "now" comes from here: real time plus an offset an admin can
 * advance, so scheduled transfers, settlement and interest can be exercised
 * in tests and demos without waiting (technical-design.md §1).
 */
@Injectable()
export class SandboxClock implements OnModuleInit {
  private offsetMs = 0n;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    // createMany + skipDuplicates is race-safe when two instances boot together; upsert is not.
    await this.prisma.sandboxClockState.createMany({ data: [{ id: 1 }], skipDuplicates: true });
    const state = await this.prisma.sandboxClockState.findUniqueOrThrow({ where: { id: 1 } });
    this.offsetMs = state.offsetMs;
  }

  now(): Date {
    return new Date(Date.now() + Number(this.offsetMs));
  }

  async advance(ms: number): Promise<Date> {
    const state = await this.prisma.sandboxClockState.update({
      where: { id: 1 },
      data: { offsetMs: { increment: BigInt(Math.round(ms)) } },
    });
    this.offsetMs = state.offsetMs;
    return this.now();
  }
}
