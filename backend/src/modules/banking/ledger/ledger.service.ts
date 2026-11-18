import { Injectable } from '@nestjs/common';
import { JournalType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { newReference } from '../common/money';
import { SandboxClock } from '../sandbox/sandbox-clock.service';
import { AccountState, applyLines, LedgerLine } from './ledger-core';

export interface PostInput {
  type: JournalType;
  description: string;
  category?: string | null;
  valueDate?: Date;
  reference?: string;
  lines: LedgerLine[];
}

type Tx = Prisma.TransactionClient;

/**
 * The ONLY writer of LedgerPosting rows and Account.balancePaise (ADR-0014).
 * Locks every touched account (in id order, so concurrent entries can't
 * deadlock), validates with the pure ledger core, then writes the entry,
 * postings and new balances in the same transaction.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: SandboxClock,
  ) {}

  /** Post inside the caller's transaction, or in a new one. */
  async post(input: PostInput, tx?: Tx) {
    if (tx) return this.postIn(tx, input);
    return this.prisma.$transaction((t) => this.postIn(t, input), { isolationLevel: 'ReadCommitted' });
  }

  private async postIn(tx: Tx, input: PostInput) {
    const ids = [...new Set(input.lines.map((l) => l.accountId))].sort();
    await tx.$queryRaw`SELECT id FROM accounts WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    // Owner status is read after the FOR UPDATE above (TD §6.2): a status change locks the same accounts.
    const rows = await tx.account.findMany({ where: { id: { in: ids } }, include: { customer: { select: { status: true } } } });

    const state = new Map<string, AccountState>(
      rows.map((a) => [
        a.id,
        {
          id: a.id,
          balancePaise: a.balancePaise,
          overdraftLimitPaise: a.overdraftLimitPaise,
          holdPaise: a.holdPaise,
          isSystem: a.type === 'SYSTEM',
          type: a.type,
          status: a.status,
          restriction: a.customer?.status === 'DEBIT_FROZEN' || a.customer?.status === 'TOTAL_FROZEN' ? a.customer.status : 'NONE',
        },
      ]),
    );
    const { newBalances, balanceAfter } = applyLines(state, input.lines, input.type);

    const now = this.clock.now();
    const valueDate = input.valueDate ?? now;
    const entry = await tx.journalEntry.create({
      data: {
        reference: input.reference ?? newReference(now),
        type: input.type,
        description: input.description,
        category: input.category ?? null,
        valueDate,
        postings: {
          create: input.lines.map((l, i) => ({
            accountId: l.accountId,
            amountPaise: l.amountPaise,
            balanceAfterPaise: balanceAfter[i],
            narration: l.narration,
            valueDate,
          })),
        },
      },
    });

    for (const [id, balance] of newBalances) {
      await tx.account.update({ where: { id }, data: { balancePaise: balance } });
    }
    return entry;
  }
}
