import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../../prisma/prisma.service';
import { maskAccount } from '../common/money';
import { AccountsService } from './accounts.service';

const inr = (paise: bigint) =>
  (Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface StatementFile {
  filename: string;
  contentType: string;
  body: Buffer;
}

/** Account statements from ledger postings (successful money movement only). */
@Injectable()
export class StatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountsService,
  ) {}

  async generate(customerId: string, accountId: string, from: Date, to: Date, format: 'pdf' | 'csv'): Promise<StatementFile> {
    const account = await this.accounts.owned(customerId, accountId);
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    const opening = await this.prisma.ledgerPosting.findFirst({
      where: { accountId, valueDate: { lt: from } },
      orderBy: [{ valueDate: 'desc' }, { createdAt: 'desc' }],
    });
    const rows = await this.prisma.ledgerPosting.findMany({
      where: { accountId, valueDate: { gte: from, lte: to } },
      include: { journalEntry: true },
      orderBy: [{ valueDate: 'asc' }, { createdAt: 'asc' }],
    });
    const openingBalance = opening?.balanceAfterPaise ?? 0n;
    const closingBalance = rows.length ? rows[rows.length - 1].balanceAfterPaise : openingBalance;
    const stamp = `${from.toISOString().slice(0, 10)}_to_${to.toISOString().slice(0, 10)}`;
    const base = `NEXUS-statement-${account.accountNumber.slice(-4)}-${stamp}`;

    if (format === 'csv') {
      const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
      // Plain numbers, no digit grouping — grouping commas would split CSV columns.
      const inr = (paise: bigint) => (Number(paise) / 100).toFixed(2);
      const lines = [
        'Date,Description,Narration,Reference,Debit,Credit,Balance',
        ...rows.map((r) =>
          [
            r.valueDate.toISOString().slice(0, 10),
            esc(r.journalEntry.description),
            esc(r.narration),
            r.journalEntry.reference,
            r.amountPaise < 0n ? inr(-r.amountPaise) : '',
            r.amountPaise > 0n ? inr(r.amountPaise) : '',
            inr(r.balanceAfterPaise),
          ].join(','),
        ),
      ];
      return { filename: `${base}.csv`, contentType: 'text/csv', body: Buffer.from(lines.join('\n'), 'utf8') };
    }

    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

    doc.fillColor('#101B35').fontSize(18).text('NEXUS BANK', { continued: true }).fontSize(10).fillColor('#5A6478').text('   Account statement — sandbox, not a real bank document');
    doc.moveDown(0.5).fontSize(10).fillColor('#101B35');
    doc.text(`${customer.firstName} ${customer.lastName}   ·   Customer ID ${customer.customerNumber ?? '-'}`);
    doc.text(`${account.type} account ${maskAccount(account.accountNumber)}   ·   IFSC ${account.ifsc}   ·   ${account.branch}`);
    doc.text(`Period ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`);
    doc.text(`Opening balance ₹${inr(openingBalance)}   ·   Closing balance ₹${inr(closingBalance)}`);
    doc.moveDown();

    const cols = [40, 105, 300, 380, 450, 515];
    const header = ['Date', 'Description', 'Reference', 'Debit', 'Credit', 'Balance'];
    doc.fontSize(8).fillColor('#5A6478');
    header.forEach((h, i) => doc.text(h, cols[i], doc.y, { width: (cols[i + 1] ?? 575) - cols[i] - 4, continued: false, lineBreak: false }));
    doc.moveDown();
    doc.fillColor('#101B35');
    for (const r of rows) {
      if (doc.y > 780) doc.addPage();
      const y = doc.y;
      const cells = [
        r.valueDate.toISOString().slice(0, 10),
        r.journalEntry.description.slice(0, 40),
        r.journalEntry.reference,
        r.amountPaise < 0n ? inr(-r.amountPaise) : '',
        r.amountPaise > 0n ? inr(r.amountPaise) : '',
        inr(r.balanceAfterPaise),
      ];
      cells.forEach((c, i) => doc.text(c, cols[i], y, { width: (cols[i + 1] ?? 575) - cols[i] - 4, lineBreak: false }));
      doc.moveDown(0.8);
    }
    if (!rows.length) doc.text('No transactions in this period.');
    doc.end();
    return { filename: `${base}.pdf`, contentType: 'application/pdf', body: await done };
  }
}
