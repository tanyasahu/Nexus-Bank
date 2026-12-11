import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ActorType, JournalType, Payment, PaymentMode, Prisma, ScheduledTransfer } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { AccountsService } from '../accounts/accounts.service';
import { BeneficiariesService } from '../beneficiaries/beneficiaries.service';
import { BankingBootstrapService, SYSTEM } from '../bootstrap/banking-bootstrap.service';
import { bankAccountTypeFilter } from '../common/account-types';
import { billAmountPaise, isValidUpiId } from '../common/banking-rules';
import { istStartOfDay, maskAccount, newReference, newUtr, toNum } from '../common/money';
import { ACCOUNT_RESTRICTED, BankingRuleError, isFreezeError } from '../common/rule-error';
import { CustomerStatusService } from '../../customer-identity/customer-status/customer-status.service';
import { LedgerService } from '../ledger/ledger.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SandboxClock } from '../sandbox/sandbox-clock.service';
import { OtpService } from './otp.service';
import { checkPaymentRules, LIMITS } from './rules';

export type CreatePaymentInput =
  | { kind: 'TRANSFER'; fromAccountId: string; beneficiaryId?: string; toOwnAccountId?: string; mode: PaymentMode; amountPaise: number; remarks?: string }
  | { kind: 'UPI'; fromAccountId: string; upiId: string; amountPaise: number; remarks?: string }
  | { kind: 'BILL'; fromAccountId: string; billerId: string; consumerNumber: string; amountPaise: number }
  // Module 03: pay the customer's own credit card bill (cards-loans-deposits TD §9.3).
  | { kind: 'CARD_BILL'; fromAccountId: string; cardId: string; amountPaise: number };

const CARD_BILL_CATEGORY = 'Credit card bill';
const cardBillLabel = (panLast4: string) => `Card bill · ••${panLast4}`;

/** Plain-language categories for spending insights (UI "Where money went"). */
const MERCHANT_CATEGORIES: Array<[RegExp, string]> = [
  [/bigbasket|blinkit|zepto|swiggy|zomato|dmart/i, 'Food & groceries'],
  [/amazon|flipkart|myntra|ajio|nykaa/i, 'Shopping'],
  [/irctc|makemytrip|uber|ola|indigo|redbus/i, 'Travel'],
];

const categoryFor = (text: string, remarks?: string | null) => {
  if (remarks && /rent/i.test(remarks)) return 'Rent & home';
  return MERCHANT_CATEGORIES.find(([re]) => re.test(text))?.[1] ?? 'Transfers';
};

const titleCase = (s: string) => s.replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const SETTLEMENT_DELAY_MS = 60_000;

/** Statuses a payment waits in before it is executed: Module 02 (OTP) and Module 08 UPI (PIN). */
export type AwaitingStatus = 'AWAITING_OTP' | 'AWAITING_PIN';

/**
 * Options for the shared executor (upi technical-design §3 "Shared executor").
 * Module 02 callers pass nothing and get exactly the Module 02 behaviour.
 */
export interface ExecuteOptions {
  /** The status the payment must still be in, checked under the row lock. */
  from: AwaitingStatus;
  /** Replaces the Module 02 resolve + rule re-check (UPI rules live in the upi module). A BankingRuleError fails the payment. */
  recheck?: (p: Payment) => Promise<void>;
  /** Status after posting. Default (Module 02): SUCCESS, or PROCESSING for an external payee. */
  outcome?: { status: 'SUCCESS' | 'PROCESSING'; simOutcome: string | null };
  /**
   * Extra writes inside the money transaction, after the status change (UPI:
   * the primary audit row per ADR-0037, collect approval). Throwing a
   * BankingRuleError rolls the money back and fails the payment.
   */
  inTx?: (tx: Prisma.TransactionClient, done: Payment) => Promise<void>;
}

interface Resolved {
  mode: PaymentMode;
  payeeName: string;
  toAccountId: string | null;
  beneficiary: { id: string; kind: 'INTERNAL' | 'EXTERNAL'; createdAt: Date } | null;
  ownTransfer: boolean;
  category: string;
  upiId?: string;
  billerId?: string;
  consumerNumber?: string;
  /** CARD_BILL only: the card paid, and what is owed on its ledger account now (≥ 0). */
  cardId?: string;
  cardOutstandingPaise?: bigint;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly accounts: AccountsService,
    private readonly beneficiaries: BeneficiariesService,
    private readonly bootstrap: BankingBootstrapService,
    private readonly otp: OtpService,
    private readonly notifications: NotificationsService,
    private readonly clock: SandboxClock,
    private readonly audit: AuditService,
    private readonly customerStatus: CustomerStatusService,
  ) {}

  // ----------------------------------------------------------- resolution

  async resolveUpi(customerId: string, upiId: string) {
    const id = upiId.trim().toLowerCase();
    if (!isValidUpiId(id)) throw new BankingRuleError('INVALID_UPI_ID', 'Enter a UPI ID like name@bank.');
    if (id.endsWith('@nxbk')) {
      const c = await this.prisma.customer.findUnique({ where: { upiId: id } });
      if (!c) throw new BankingRuleError('INVALID_UPI_ID', 'No NEXUS customer has this UPI ID.');
      if (c.id === customerId) throw new BankingRuleError('SAME_ACCOUNT', 'This is your own UPI ID.');
      // The payee's primary BANK account only (TD §9.2 item 2).
      const primary = await this.prisma.account.findFirst({ where: { customerId: c.id, isPrimary: true, status: 'ACTIVE', type: bankAccountTypeFilter() } });
      if (!primary) throw new BankingRuleError('INVALID_UPI_ID', 'This UPI ID can’t receive money right now.');
      return { upiId: id, payeeName: `${c.firstName} ${c.lastName}`, internal: true, accountId: primary.id };
    }
    // Any other handle is a simulated external payee (ADR-0016 §4).
    return { upiId: id, payeeName: titleCase(id.split('@')[0]), internal: false, accountId: null };
  }

  private async resolve(customerId: string, input: CreatePaymentInput): Promise<Resolved> {
    if (input.kind === 'CARD_BILL') {
      // Reads the cards table directly, so Module 02 needs no Module 03 provider (TD §9.2 wiring).
      const card = await this.prisma.card.findFirst({ where: { id: input.cardId, customerId } });
      if (!card) throw new NotFoundException('Card not found.');
      if (card.kind !== 'CREDIT') throw new BankingRuleError('CARD_NOT_CREDIT', 'Only a credit card bill can be paid here.');
      // Any card status: a blocked card's replacement shares the same ledger account.
      const cardAccount = await this.prisma.account.findUniqueOrThrow({ where: { id: card.accountId } });
      return {
        mode: 'INTERNAL',
        payeeName: `Signature Credit Card ••${card.panLast4}`,
        toAccountId: card.accountId,
        beneficiary: null,
        ownTransfer: true,
        category: CARD_BILL_CATEGORY,
        cardId: card.id,
        cardOutstandingPaise: cardAccount.balancePaise < 0n ? -cardAccount.balancePaise : 0n,
      };
    }
    if (input.kind === 'TRANSFER') {
      if (input.toOwnAccountId) {
        const to = await this.accounts.owned(customerId, input.toOwnAccountId);
        if (to.id === input.fromAccountId) throw new BankingRuleError('SAME_ACCOUNT', 'Choose a different account to send to.');
        return {
          mode: 'INTERNAL',
          payeeName: `Own account · ${to.type.toLowerCase()} ${to.accountNumber.slice(-4)}`,
          toAccountId: to.id,
          beneficiary: null,
          ownTransfer: true,
          category: 'Transfers',
        };
      }
      if (!input.beneficiaryId) throw new BankingRuleError('PAYEE_REQUIRED', 'Choose who to send money to.');
      const b = await this.beneficiaries.owned(customerId, input.beneficiaryId);
      return {
        mode: input.mode,
        payeeName: b.nickname || b.name,
        toAccountId: b.internalAccountId,
        beneficiary: { id: b.id, kind: b.kind, createdAt: b.createdAt },
        ownTransfer: false,
        category: categoryFor(b.name, input.remarks),
      };
    }
    if (input.kind === 'UPI') {
      const r = await this.resolveUpi(customerId, input.upiId);
      return {
        mode: 'UPI',
        payeeName: r.payeeName,
        toAccountId: r.accountId,
        beneficiary: null,
        ownTransfer: false,
        category: categoryFor(r.upiId, input.remarks),
        upiId: r.upiId,
      };
    }
    const biller = await this.prisma.biller.findUnique({ where: { id: input.billerId } });
    if (!biller) throw new NotFoundException('Biller not found.');
    if (!input.consumerNumber?.trim()) throw new BankingRuleError('CONSUMER_REQUIRED', `Enter your ${biller.consumerLabel}.`);
    return {
      mode: 'BILLPAY',
      payeeName: biller.name,
      toAccountId: null,
      beneficiary: null,
      ownTransfer: false,
      category: 'Bills',
      billerId: biller.id,
      consumerNumber: input.consumerNumber.trim(),
    };
  }

  /** Today's (IST) money sent, excluding own-account transfers and card bills (ADR-0020 §6). */
  async usedToday(customerId: string, tx: Prisma.TransactionClient = this.prisma) {
    const r = await tx.payment.aggregate({
      _sum: { amountPaise: true },
      where: {
        customerId,
        status: { in: ['SUCCESS', 'PROCESSING'] },
        createdAt: { gte: istStartOfDay(this.clock.now()) },
        kind: { not: 'CARD_BILL' },
        NOT: { kind: 'TRANSFER', beneficiaryId: null },
      },
    });
    return r._sum.amountPaise ?? 0n;
  }

  private async rules(customerId: string, input: { kind: CreatePaymentInput['kind']; fromAccountId: string; amountPaise: bigint }, r: Resolved) {
    // Bank-only: a card or deposit ledger account as the source → ACCOUNT_NOT_ELIGIBLE (TD §9.3 item 3).
    const from = await this.accounts.owned(customerId, input.fromAccountId);
    if (from.status !== 'ACTIVE') throw new BankingRuleError('ACCOUNT_CLOSED', 'This account is closed.');
    if (r.toAccountId === from.id) throw new BankingRuleError('SAME_ACCOUNT', 'You can’t send money to the same account.');
    const available = from.balancePaise + from.overdraftLimitPaise - from.holdPaise;
    if (r.ownTransfer || input.kind === 'CARD_BILL') {
      // Moving money between your own accounts (incl. paying your own card) isn't
      // "sending" — no daily limit or fee.
      if (input.amountPaise <= 0n) throw new BankingRuleError('INVALID_AMOUNT', 'Enter an amount greater than zero.');
      // Early, friendly check only; the ledger's CARD_OVERPAYMENT invariant is the guarantee (TD §4.1).
      if (r.cardOutstandingPaise !== undefined && input.amountPaise > r.cardOutstandingPaise) {
        throw new BankingRuleError('CARD_OVERPAYMENT', 'This is more than you owe on the card.', {
          outstandingPaise: toNum(r.cardOutstandingPaise),
        });
      }
      if (input.amountPaise > available) throw new BankingRuleError('INSUFFICIENT_FUNDS', 'Not enough money in this account for this payment.');
      return { feePaise: 0n, totalPaise: input.amountPaise };
    }
    return checkPaymentRules({
      kind: input.kind,
      mode: r.mode,
      amountPaise: input.amountPaise,
      availablePaise: available,
      usedTodayPaise: await this.usedToday(customerId),
      beneficiary: r.beneficiary
        ? { ...r.beneficiary, usedSinceCreatedPaise: await this.beneficiaries.usedSince(r.beneficiary.id, r.beneficiary.createdAt) }
        : null,
      now: this.clock.now(),
    });
  }

  // ------------------------------------------------------------- endpoints

  limits(customerId: string) {
    return this.usedToday(customerId).then((used) => ({
      dailyLimitPaise: toNum(LIMITS.dailyLimitPaise),
      usedTodayPaise: toNum(used),
      impsMaxPaise: toNum(LIMITS.impsMaxPaise),
      impsFeePaise: toNum(LIMITS.impsFeePaise),
      rtgsMinPaise: toNum(LIMITS.rtgsMinPaise),
      newBeneficiaryCapPaise: toNum(LIMITS.newBeneficiaryCapPaise),
      upiMaxPaise: toNum(LIMITS.upiMaxPaise),
    }));
  }

  /** ADR-0043 §3: UPI moved to the upi module (PIN flow); the OTP-based UPI path is retired. */
  private refuseUpi(input: CreatePaymentInput) {
    if (input.kind === 'UPI') throw new BankingRuleError('UPI_MOVED', 'UPI payments now use the UPI PIN flow (/upi/payments).');
  }

  async quote(customerId: string, input: CreatePaymentInput) {
    await this.customerStatus.assertCanDebit(customerId); // TD §6.4: plain refusal before anything else
    this.refuseUpi(input);
    const r = await this.resolve(customerId, input);
    const amount = BigInt(input.amountPaise);
    const { feePaise, totalPaise } = await this.rules(customerId, { ...input, amountPaise: amount }, r);
    const warnings: string[] = [];
    if (r.beneficiary && this.clock.now().getTime() - r.beneficiary.createdAt.getTime() < LIMITS.newBeneficiaryWindowMs) {
      warnings.push('First payment to a new payee. Make sure you know this person.');
    }
    return { mode: r.mode, amountPaise: toNum(amount), feePaise: toNum(feePaise), totalPaise: toNum(totalPaise), payeeName: r.payeeName, warnings };
  }

  async create(customerId: string, idempotencyKey: string, input: CreatePaymentInput) {
    await this.customerStatus.assertCanDebit(customerId);
    this.refuseUpi(input);
    const existing = await this.prisma.payment.findUnique({ where: { customerId_idempotencyKey: { customerId, idempotencyKey } } });
    if (existing) return this.createResponse(existing);

    const r = await this.resolve(customerId, input);
    const amount = BigInt(input.amountPaise);
    if (input.kind === 'BILL' && amount !== billAmountPaise(r.billerId!, r.consumerNumber!)) {
      throw new BankingRuleError('BILL_AMOUNT_MISMATCH', 'The amount doesn’t match the bill. Fetch the bill again.');
    }
    const { feePaise } = await this.rules(customerId, { ...input, amountPaise: amount }, r);

    let payment: Payment;
    try {
      payment = await this.prisma.payment.create({
        data: {
          customerId,
          fromAccountId: input.fromAccountId,
          kind: input.kind,
          mode: r.mode,
          beneficiaryId: r.beneficiary?.id ?? null,
          toAccountId: r.toAccountId,
          payeeName: r.payeeName,
          upiId: r.upiId ?? null,
          billerId: r.billerId ?? null,
          consumerNumber: r.consumerNumber ?? null,
          cardId: r.cardId ?? null,
          amountPaise: amount,
          feePaise,
          remarks: 'remarks' in input ? input.remarks?.trim() || null : null,
          category: r.category,
          status: 'AWAITING_OTP',
          reference: newReference(this.clock.now()),
          idempotencyKey,
          createdAt: this.clock.now(),
        },
      });
    } catch (e) {
      // Concurrent duplicate with the same key: return the one that won.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const won = await this.prisma.payment.findUniqueOrThrow({ where: { customerId_idempotencyKey: { customerId, idempotencyKey } } });
        return this.createResponse(won);
      }
      throw e;
    }
    return this.createResponse(payment);
  }

  private async createResponse(p: Payment) {
    if (p.status !== 'AWAITING_OTP') return { paymentId: p.id, status: p.status, otpExpiresAt: null, devOtp: null };
    const otp = await this.otp.issue(p.customerId, 'PAYMENT', p.id);
    return { paymentId: p.id, status: p.status, ...otp };
  }

  async resendOtp(customerId: string, paymentId: string) {
    const p = await this.owned(customerId, paymentId);
    if (p.status !== 'AWAITING_OTP') throw new BankingRuleError('NOT_AWAITING_OTP', 'This payment is already finished.');
    return this.otp.issue(customerId, 'PAYMENT', p.id);
  }

  async confirm(customerId: string, paymentId: string, otp: string) {
    const p = await this.owned(customerId, paymentId);
    if (p.status !== 'AWAITING_OTP') return this.receipt(p); // idempotent retry
    const check = await this.otp.verify(p.id, otp);
    if (!check.ok) {
      if (check.exhausted) {
        await this.fail(p, 'AUTH_FAILED', 'Too many wrong codes, so we stopped this payment. No money was taken.');
        return this.receipt(await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } }));
      }
      throw new BankingRuleError('OTP_INVALID', `That code isn’t right. ${check.attemptsLeft} attempt(s) left.`, {
        attemptsLeft: check.attemptsLeft,
      });
    }
    return this.receipt(await this.execute(p.id));
  }

  /**
   * Moves the money. Used for confirmed payments, scheduled runs and (Module 08)
   * PIN-authorised UPI payments. Locks the payment row so a double confirm can't
   * execute twice; re-checks every rule because the balance may have changed
   * since the quote. With `from: 'AWAITING_PIN'` the caller owns notifications
   * and the audit row (written in `inTx`), and afterExecuted is skipped.
   */
  async execute(paymentId: string, opts: ExecuteOptions = { from: 'AWAITING_OTP' }) {
    const from = opts.from;
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (opts.recheck) {
      try {
        await opts.recheck(p);
      } catch (e) {
        if (e instanceof BankingRuleError) {
          await this.fail(p, isFreezeError(e) ? ACCOUNT_RESTRICTED : e.code, (e.getResponse() as { message: string }).message, from);
          return this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
        }
        throw e;
      }
      return this.post(p, opts);
    }
    const ruleInput: CreatePaymentInput =
      p.kind === 'TRANSFER'
        ? { kind: 'TRANSFER', fromAccountId: p.fromAccountId, beneficiaryId: p.beneficiaryId ?? undefined, toOwnAccountId: p.beneficiaryId ? undefined : p.toAccountId ?? undefined, mode: p.mode, amountPaise: Number(p.amountPaise), remarks: p.remarks ?? undefined }
        : p.kind === 'UPI'
          ? { kind: 'UPI', fromAccountId: p.fromAccountId, upiId: p.upiId!, amountPaise: Number(p.amountPaise) }
          : p.kind === 'CARD_BILL'
            ? { kind: 'CARD_BILL', fromAccountId: p.fromAccountId, cardId: p.cardId!, amountPaise: Number(p.amountPaise) }
            : { kind: 'BILL', fromAccountId: p.fromAccountId, billerId: p.billerId!, consumerNumber: p.consumerNumber!, amountPaise: Number(p.amountPaise) };

    try {
      const r = await this.resolve(p.customerId, ruleInput);
      // Exclude this payment from "used today" — it isn't SUCCESS/PROCESSING yet.
      await this.rules(p.customerId, { kind: ruleInput.kind, fromAccountId: p.fromAccountId, amountPaise: p.amountPaise }, r);
    } catch (e) {
      if (e instanceof BankingRuleError) {
        await this.fail(p, e.code, (e.getResponse() as { message: string }).message, from);
        return this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
      }
      throw e;
    }
    return this.post(p, opts);
  }

  /** The locked, single-transaction half of execute(): ledger entry + status (+ the caller's in-tx writes). */
  private async post(p: Payment, opts: ExecuteOptions) {
    const expected = opts.from;
    try {
      const done = await this.prisma.$transaction(
        async (tx) => {
          const [locked] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM payments WHERE id = ${p.id} FOR UPDATE`;
          if (locked.status !== expected) return tx.payment.findUniqueOrThrow({ where: { id: p.id } });

          const from = await tx.account.findUniqueOrThrow({ where: { id: p.fromAccountId } });
          const external = p.toAccountId === null && p.kind !== 'BILL';
          const counter = p.toAccountId ?? (await this.bootstrap.systemAccountId(p.kind === 'BILL' ? SYSTEM.BILLERS : SYSTEM.EXTERNAL));
          const modeLabel = p.mode === 'INTERNAL' ? 'Transfer' : p.mode === 'BILLPAY' ? 'BillPay' : p.mode;
          const customer = await tx.customer.findUniqueOrThrow({ where: { id: p.customerId } });
          const card = p.kind === 'CARD_BILL' ? await tx.card.findUniqueOrThrow({ where: { id: p.cardId! } }) : null;

          const lines = card
            ? [
                // TD §4.1 / §9.3 item 9: card-bill narrations, not the generic transfer ones.
                { accountId: from.id, amountPaise: -p.amountPaise, narration: cardBillLabel(card.panLast4) },
                { accountId: counter, amountPaise: p.amountPaise, narration: 'Payment received — thank you' },
              ]
            : [
                { accountId: from.id, amountPaise: -p.amountPaise, narration: `${modeLabel} · to ${p.upiId ?? p.payeeName}` },
                { accountId: counter, amountPaise: p.amountPaise, narration: `${modeLabel} · from ${customer.firstName} ${customer.lastName}` },
              ];
          if (p.feePaise > 0n) {
            lines.push(
              { accountId: from.id, amountPaise: -p.feePaise, narration: `${p.mode} charges` },
              { accountId: await this.bootstrap.systemAccountId(SYSTEM.FEES), amountPaise: p.feePaise, narration: `${p.mode} fee` },
            );
          }
          const entry = await this.ledger.post(
            {
              type: card
                ? JournalType.CARD_BILL
                : p.kind === 'BILL'
                  ? JournalType.BILL
                  : p.kind === 'UPI'
                    ? JournalType.UPI
                    : JournalType.TRANSFER,
              description: card ? cardBillLabel(card.panLast4) : p.kind === 'BILL' ? `Bill · ${p.payeeName}` : p.payeeName,
              category: p.category,
              reference: p.reference,
              lines,
            },
            tx,
          );
          const status = opts.outcome?.status ?? (external ? 'PROCESSING' : 'SUCCESS');
          const updated = await tx.payment.update({
            where: { id: p.id },
            data: {
              status,
              journalEntryId: entry.id,
              utr: p.mode === 'INTERNAL' ? null : newUtr(),
              completedAt: status === 'PROCESSING' ? null : this.clock.now(),
              ...(opts.outcome ? { simOutcome: opts.outcome.simOutcome } : {}),
            },
          });
          if (opts.inTx) await opts.inTx(tx, updated);
          return updated;
        },
        { timeout: 30_000 },
      );
      if (expected === 'AWAITING_OTP') await this.afterExecuted(done);
      return done;
    } catch (e) {
      if (e instanceof BankingRuleError) {
        // A freeze on either side (sender debit, or a total-frozen receiver) stops it with one customer-facing code (TD §6.4).
        if (isFreezeError(e)) {
          await this.fail(p, ACCOUNT_RESTRICTED, 'Account restricted.', expected);
          return this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
        }
        await this.fail(p, e.code, (e.getResponse() as { message: string }).message, expected);
        return this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
      }
      throw e;
    }
  }

  private async afterExecuted(p: Payment) {
    const rupees = `₹${(Number(p.amountPaise) / 100).toLocaleString('en-IN')}`;
    await this.notifications.notify(
      p.customerId,
      'PAYMENT',
      p.status === 'SUCCESS' ? `Money sent to ${p.payeeName}` : `Sending ${rupees} to ${p.payeeName}`,
      p.status === 'SUCCESS' ? `${rupees} sent. Ref ${p.reference}.` : `${rupees} is on its way. It should reach in about a minute (sandbox).`,
    );
    if (p.toAccountId && p.status === 'SUCCESS' && p.beneficiaryId !== null) {
      const to = await this.prisma.account.findUnique({ where: { id: p.toAccountId } });
      const sender = await this.prisma.customer.findUnique({ where: { id: p.customerId } });
      if (to?.customerId && to.customerId !== p.customerId) {
        await this.notifications.notify(to.customerId, 'PAYMENT_RECEIVED', 'Money received', `${rupees} received from ${sender?.firstName} ${sender?.lastName}.`);
      }
    }
    if (p.kind === 'UPI' && p.toAccountId && p.status === 'SUCCESS') {
      const to = await this.prisma.account.findUnique({ where: { id: p.toAccountId } });
      if (to?.customerId) await this.notifications.notify(to.customerId, 'PAYMENT_RECEIVED', 'Money received', `${rupees} received by UPI.`);
    }
    await this.audit.write({
      customerId: p.customerId,
      actorType: p.scheduledTransferId ? ActorType.SYSTEM : ActorType.CUSTOMER,
      actorId: p.scheduledTransferId ? null : p.customerId,
      action: 'PAYMENT_EXECUTED',
      metadata: { paymentId: p.id, kind: p.kind, mode: p.mode, amountPaise: p.amountPaise.toString(), status: p.status },
    });
  }

  /**
   * AWAITING_* → FAILED. Module 02 (AWAITING_OTP) is unchanged. For a UPI
   * payment (AWAITING_PIN) the status change and its audit row are written
   * together, and only if this call made the transition (ADR-0037); returns
   * whether it did.
   */
  async fail(p: Payment, code: string, message: string, from: AwaitingStatus = 'AWAITING_OTP'): Promise<boolean> {
    if (from === 'AWAITING_PIN') {
      const moved = await this.prisma.$transaction(async (tx) => {
        const r = await tx.payment.updateMany({
          where: { id: p.id, status: 'AWAITING_PIN' },
          data: { status: 'FAILED', failureCode: code, completedAt: this.clock.now() },
        });
        if (r.count) {
          await this.audit.write(
            {
              customerId: p.customerId,
              actorType: ActorType.CUSTOMER,
              actorId: p.customerId,
              action: 'PAYMENT_FAILED',
              reason: code,
              metadata: { paymentId: p.id, kind: p.kind, amountPaise: p.amountPaise.toString(), upiRef: p.upiRef },
            },
            tx,
          );
        }
        return r.count > 0;
      });
      if (moved) {
        await this.notifications.notify(p.customerId, 'PAYMENT_FAILED', `Payment to ${p.payeeName} didn’t go`, `${message} No money was taken.`);
      }
      return moved;
    }
    await this.prisma.payment.updateMany({
      where: { id: p.id, status: 'AWAITING_OTP' },
      data: { status: 'FAILED', failureCode: code, completedAt: this.clock.now() },
    });
    await this.notifications.notify(p.customerId, 'PAYMENT_FAILED', `Payment to ${p.payeeName} didn’t go`, `${message} No money was taken.`);
    await this.audit.write({
      customerId: p.customerId,
      actorType: p.scheduledTransferId ? ActorType.SYSTEM : ActorType.CUSTOMER,
      actorId: p.scheduledTransferId ? null : p.customerId,
      action: 'PAYMENT_FAILED',
      reason: code,
      metadata: { paymentId: p.id },
    });
    return true;
  }

  /**
   * A scheduled run that was refused before a payment row existed (limit,
   * balance, removed payee): persist it as FAILED so it shows in history as
   * "didn't go — not taken" (no money moved), and audit it. Idempotent on the
   * run key, like the run itself.
   */
  async recordFailedRun(s: ScheduledTransfer, runKey: string, code: string, message: string) {
    const existing = await this.prisma.payment.findUnique({ where: { customerId_idempotencyKey: { customerId: s.customerId, idempotencyKey: runKey } } });
    if (existing) return existing;
    const b = await this.prisma.beneficiary.findUnique({ where: { id: s.beneficiaryId } });
    let payment: Payment;
    try {
      payment = await this.prisma.payment.create({
        data: {
          customerId: s.customerId,
          fromAccountId: s.fromAccountId,
          kind: 'TRANSFER',
          mode: s.mode,
          beneficiaryId: s.beneficiaryId,
          toAccountId: b?.internalAccountId ?? null,
          payeeName: b ? b.nickname || b.name : 'Removed payee',
          amountPaise: s.amountPaise,
          remarks: s.remarks,
          category: 'Transfers',
          status: 'FAILED',
          failureCode: code,
          reference: newReference(this.clock.now()),
          scheduledTransferId: s.id,
          idempotencyKey: runKey,
          createdAt: this.clock.now(),
          completedAt: this.clock.now(),
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.payment.findUniqueOrThrow({ where: { customerId_idempotencyKey: { customerId: s.customerId, idempotencyKey: runKey } } });
      }
      throw e;
    }
    await this.audit.write({
      customerId: s.customerId,
      actorType: ActorType.SYSTEM,
      action: 'PAYMENT_FAILED',
      reason: code,
      metadata: { paymentId: payment.id, scheduleId: s.id, runKey, message },
    });
    return payment;
  }

  /** Simulated rail settlement: external payments become SUCCESS after a short delay. */
  async settleProcessing() {
    const due = new Date(this.clock.now().getTime() - SETTLEMENT_DELAY_MS);
    // UPI payments with a simulated outcome are settled or reversed by the upi module (ADR-0044 §5).
    const ready = await this.prisma.payment.findMany({ where: { status: 'PROCESSING', simOutcome: null, createdAt: { lte: due } } });
    for (const p of ready) {
      const updated = await this.prisma.payment.updateMany({
        where: { id: p.id, status: 'PROCESSING' },
        data: { status: 'SUCCESS', completedAt: this.clock.now() },
      });
      if (updated.count) {
        await this.audit.write({
          customerId: p.customerId,
          actorType: ActorType.SYSTEM,
          action: 'PAYMENT_SETTLED',
          metadata: { paymentId: p.id, from: 'PROCESSING', to: 'SUCCESS', mode: p.mode, amountPaise: p.amountPaise.toString(), utr: p.utr },
        });
        await this.notifications.notify(p.customerId, 'PAYMENT', `Money reached ${p.payeeName}`, `₹${(Number(p.amountPaise) / 100).toLocaleString('en-IN')} reached ${p.payeeName}. Ref ${p.reference}.`);
      }
    }
    return ready.length;
  }

  // -------------------------------------------------------------- reading

  async owned(customerId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, customerId } });
    if (!p) throw new NotFoundException('Payment not found.');
    return p;
  }

  receipt(p: Payment) {
    return {
      paymentId: p.id,
      kind: p.kind,
      status: p.status,
      reference: p.reference,
      utr: p.utr,
      amountPaise: toNum(p.amountPaise),
      feePaise: toNum(p.feePaise),
      payeeName: p.payeeName,
      mode: p.mode,
      remarks: p.remarks,
      createdAt: p.createdAt,
      completedAt: p.completedAt,
      failureCode: p.failureCode,
    };
  }

  async get(customerId: string, paymentId: string) {
    return this.receipt(await this.owned(customerId, paymentId));
  }

  async history(customerId: string, page = 1, pageSize = 20) {
    const where = { customerId, status: { notIn: ['AWAITING_OTP' as const, 'AWAITING_PIN' as const] } };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.payment.count({ where }),
    ]);
    return { items: items.map((p) => this.receipt(p)), total, page, pageSize };
  }

  async receiptPdf(customerId: string, paymentId: string): Promise<Buffer> {
    const p = await this.owned(customerId, paymentId);
    const from = await this.prisma.account.findUniqueOrThrow({ where: { id: p.fromAccountId } });
    const doc = new PDFDocument({ size: 'A5', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
    const rupees = (paise: bigint) => `Rs ${(Number(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
    doc.fillColor('#101B35').fontSize(16).text('NEXUS BANK');
    doc.fontSize(9).fillColor('#5A6478').text('Payment receipt — sandbox, no real money moved').moveDown();
    const rows: Array<[string, string]> = [
      ['Status', p.status],
      ['Paid to', p.payeeName],
      ['Amount', rupees(p.amountPaise)],
      ['Fee', rupees(p.feePaise)],
      ['Mode', p.mode],
      ['From', `${from.type} ${maskAccount(from.accountNumber)}`],
      ['Reference no.', p.reference],
      ['UTR', p.utr ?? '-'],
      ['Date & time', p.createdAt.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'],
      ['Remarks', p.remarks ?? '-'],
    ];
    doc.fillColor('#101B35').fontSize(10);
    for (const [k, v] of rows) doc.text(`${k}: ${v}`);
    doc.end();
    return done;
  }
}
