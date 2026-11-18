import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ActorType, Prisma, ProductAction } from '@prisma/client';
import { AuditService } from '../../customer-identity/audit/audit.service';
import { Registry } from '../../banking/common/registries';
import { BankingRuleError } from '../../banking/common/rule-error';
import { NotificationsService } from '../../banking/notifications/notifications.service';
import { SandboxClock } from '../../banking/sandbox/sandbox-clock.service';
import { ConfirmBody, PRODUCT_ACTION_HANDLERS, ProductActionHandler } from '../product-actions/product-action-handlers';
import { ProductActionsService } from '../product-actions/product-actions.service';
import { pinError } from './card-rules';
import { CardsService, lockCard } from './cards.service';

/**
 * CARD_PIN_CHANGE (ADR-0019 §5, TD §4.3). The PIN is validated before the OTP
 * and then discarded: it is never stored, logged, audited or put in payload/result.
 */
@Injectable()
export class CardPinHandler implements ProductActionHandler, OnModuleInit {
  readonly kind = 'CARD_PIN_CHANGE' as const;
  readonly customerLock = false;

  constructor(
    @Inject(PRODUCT_ACTION_HANDLERS) private readonly handlers: Registry<ProductActionHandler>,
    private readonly actions: ProductActionsService,
    private readonly cards: CardsService,
    private readonly clock: SandboxClock,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  /** Step 1: POST /cards/:id/pin/request (caller wraps in IdempotencyService). */
  async request(customerId: string, cardId: string, idempotencyKey: string) {
    const card = await this.cards.owned(customerId, cardId);
    if (card.status !== 'ACTIVE') throw new BankingRuleError('INVALID_STATE', 'The PIN can be changed only on an active card.');
    return this.actions.create(customerId, 'CARD_PIN_CHANGE', cardId, { cardId }, idempotencyKey);
  }

  preValidate(_action: ProductAction, body: ConfirmBody) {
    const code = pinError(body.newPin, body.confirmPin);
    if (code === 'PIN_INVALID') throw new BankingRuleError(code, 'Choose 4 digits that aren’t all the same or a straight sequence like 1234.');
    if (code === 'PIN_MISMATCH') throw new BankingRuleError(code, 'The two PINs don’t match.');
  }

  async execute(tx: Prisma.TransactionClient, action: ProductAction) {
    const c = await lockCard(tx, action.targetId!);
    if (c.status !== 'ACTIVE') throw new BankingRuleError('INVALID_STATE', 'The PIN can be changed only on an active card.');
    const now = this.clock.now();
    await tx.card.update({ where: { id: c.id }, data: { pinSetAt: now } });
    return { pinSetAt: now.toISOString() };
  }

  /** ADR-0037: the audit row commits with the PIN change. */
  async auditInTx(tx: Prisma.TransactionClient, action: ProductAction) {
    await this.audit.write({ customerId: action.customerId, actorType: ActorType.CUSTOMER, actorId: action.customerId, action: 'CARD_PIN_CHANGED', metadata: { cardId: action.targetId, actionId: action.id } }, tx);
  }

  async afterDone(action: ProductAction) {
    const card = await this.cards.owned(action.customerId, action.targetId!);
    await this.notifications.notify(action.customerId, 'CARD_PIN_CHANGED', `PIN changed for card ••${card.panLast4}`, 'If this wasn’t you, block the card under Cards.');
  }
}
