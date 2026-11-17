import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { AccountsService } from './accounts.service';

/** Opens the sandbox savings account when a customer is activated (ADR-0011). */
@Injectable()
export class ActivationListener {
  constructor(private readonly accounts: AccountsService) {}

  @OnEvent('customer.activated', { promisify: true })
  async onActivated(payload: { customerId: string }) {
    await this.accounts.openInitial(payload.customerId);
  }
}
