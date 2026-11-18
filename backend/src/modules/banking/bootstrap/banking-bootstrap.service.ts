import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export const SYSTEM = {
  FUNDING: 'SANDBOX_FUNDING',
  EXTERNAL: 'EXTERNAL_CLEARING',
  BILLERS: 'BILLERS',
  FEES: 'FEE_INCOME',
  INTEREST: 'INTEREST_EXPENSE',
  // Module 03 (cards-loans-deposits technical-design §4.1, ADR-0025 §1)
  LOAN_FUNDING: 'LOAN_FUNDING',
  LOAN_INTEREST: 'LOAN_INTEREST_INCOME',
  CARD_SETTLEMENT: 'CARD_SETTLEMENT', // the simulated card network — no real network is contacted (SOW §7)
} as const;

const SYSTEM_ACCOUNTS: Array<{ code: string; number: string }> = [
  { code: SYSTEM.FUNDING, number: '000000000001' },
  { code: SYSTEM.EXTERNAL, number: '000000000002' },
  { code: SYSTEM.BILLERS, number: '000000000003' },
  { code: SYSTEM.FEES, number: '000000000004' },
  { code: SYSTEM.INTEREST, number: '000000000005' },
  { code: SYSTEM.LOAN_FUNDING, number: '000000000006' },
  { code: SYSTEM.LOAN_INTEREST, number: '000000000007' },
  { code: SYSTEM.CARD_SETTLEMENT, number: '000000000008' },
];

// Sandbox relationship managers (ADR-0016 §2) — fictional, numbers are not real.
const RMS = [
  { id: 'rm-neha-iyer', name: 'Neha Iyer', phone: '+91 80 4000 1001', email: 'neha.iyer@nexusbank.example', initials: 'NI' },
  { id: 'rm-arjun-mehta', name: 'Arjun Mehta', phone: '+91 80 4000 1002', email: 'arjun.mehta@nexusbank.example', initials: 'AM' },
  { id: 'rm-kavya-rao', name: 'Kavya Rao', phone: '+91 80 4000 1003', email: 'kavya.rao@nexusbank.example', initials: 'KR' },
];

// Simulated billers (ADR-0016 §4) — no real BBPS connection. There is no card
// biller: card bills are paid with the CARD_BILL payment kind, which credits the
// card's own ledger account (cards-loans-deposits technical-design §9.2 item 6;
// the migration module03_foundation deletes the old 'nexus-card' row).
const BILLERS = [
  { id: 'bescom', name: 'BESCOM Electricity', category: 'Electricity', consumerLabel: 'Account ID' },
  { id: 'tata-power', name: 'Tata Power', category: 'Electricity', consumerLabel: 'Consumer number' },
  { id: 'airtel-postpaid', name: 'Airtel Postpaid', category: 'Mobile', consumerLabel: 'Mobile number' },
  { id: 'jio-postpaid', name: 'Jio Postpaid', category: 'Mobile', consumerLabel: 'Mobile number' },
  { id: 'act-fibernet', name: 'ACT Fibernet', category: 'Broadband', consumerLabel: 'Account number' },
  { id: 'indane-gas', name: 'Indane Gas', category: 'Gas', consumerLabel: 'LPG ID' },
  { id: 'bwssb', name: 'BWSSB Water', category: 'Water', consumerLabel: 'RR number' },
  { id: 'tata-play', name: 'Tata Play DTH', category: 'DTH', consumerLabel: 'Subscriber ID' },
];

/** Idempotent seed of reference data every environment needs. */
@Injectable()
export class BankingBootstrapService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  // createMany + skipDuplicates: race-safe if two instances boot at once (upsert is not).
  async onModuleInit() {
    await this.prisma.account.createMany({
      data: SYSTEM_ACCOUNTS.map((s) => ({ systemCode: s.code, accountNumber: s.number, type: 'SYSTEM' as const })),
      skipDuplicates: true,
    });
    await this.prisma.relationshipManager.createMany({ data: RMS, skipDuplicates: true });
    await this.prisma.biller.createMany({ data: BILLERS, skipDuplicates: true });
  }

  async systemAccountId(code: string): Promise<string> {
    const a = await this.prisma.account.findUniqueOrThrow({ where: { systemCode: code } });
    return a.id;
  }
}
