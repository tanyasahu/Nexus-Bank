# ADR-0020: Credit card account model, statements, bill payment, simulated purchases

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03)

## Context

The design shows a *Signature Credit Card* with "To pay ₹38,420 · Pay by 20 Nov"
and a "Pay card bill" action, on the dashboard widget and the Cards screen. The
admin product list shows:
- "Signature Credit Card — Card — 2,500 fee · 3.5% p.m."
- "Infinite Metal Card — 10,000 fee · invite only"

There is no merchant network (SOW §7), so card spending has to be generated
some other way.

## Decision

1. **Products.**
   - Customers can apply only for the **Signature Credit Card**. Its joining fee
     is ₹2,500, charged once when the card is issued.
   - *Infinite Metal Card* appears under "Apply for a card" as "Invite only — not
     available in the sandbox", with no apply button.
2. **Ledger model.** Each credit card owns one ledger `Account` of type
   `CREDIT_CARD`.
   - `overdraftLimitPaise` holds the credit limit.
   - The balance is always ≤ 0. The outstanding amount is −balance.
   - Available credit = balance + limit. This is the same formula Module 02
     uses, so the existing "available ≥ 0" check in `LedgerService` enforces the
     credit limit with no new code.
   - **The balance can never go above 0, and the ledger enforces it.**
     `applyLines` rejects any entry that would leave a CREDIT_CARD account
     above 0 with `CARD_OVERPAYMENT`. It runs after `LedgerService` has
     locked the accounts, so concurrent bill payments can't overpay together.
     The card-bill service's own `amount ≤ outstanding` check only gives an
     early, friendly error.
   - The account number is `CC-` + 8 digits. It is non-numeric, so it can
     never be typed in as a payee account number.
   - CREDIT_CARD accounts are not bank accounts (`BANK_ACCOUNT_TYPES`,
     ADR-0025 §1). They are left out of My Accounts, total balances, payee
     lookup, payment and schedule sources, and the relationship-tier
     calculation.
3. **Simulated purchases.** Debit and credit cards both get a "Sandbox: simulate
   a purchase" action, clearly labelled as such.
   - The customer enters:
     - a merchant (free text, or one of the seeded demo merchants)
     - an amount
     - a channel: POS, ONLINE, CONTACTLESS or ATM
     - whether the purchase is international
   - The purchase goes through the same control checks a card network would
     apply. This is **the one check order**, identical to technical-design
     §5.2; the first failing check gives the decline code:
     1. card blocked (`CARD_BLOCKED`)
     2. card locked (`CARD_LOCKED`)
     3. ATM on a credit card (`ATM_NOT_SUPPORTED`)
     4. channel disabled: the online or contactless toggle is off, or that
        channel's limit is ₹0 (`CHANNEL_DISABLED`)
     5. international not enabled (`INTERNATIONAL_DISABLED`)
     6. contactless per-transaction cap of ₹5,000 (`CONTACTLESS_TXN_CAP`)
     7. daily channel limit (`DAILY_LIMIT_EXCEEDED`)
     8. enough funds (`INSUFFICIENT_FUNDS`, debit) or credit
        (`CREDIT_LIMIT_EXCEEDED`, credit)

     Static checks on the card and the request come first. The two checks
     that depend on other transactions (7 and 8) run last, inside the
     transaction, after the card row lock.
   - An approved purchase posts to the `CARD_SETTLEMENT` system account, which
     stands in for the card network.
   - A declined purchase is recorded with a reason code. No money moves, and the
     customer gets a notification. The DECLINED record is written after the
     purchase transaction rolls back, so nothing from the failed attempt
     survives except the record of it.
   - ATM is for debit cards only. Cash advances on a credit card aren't offered.
   - No OTP is required, because a real card purchase isn't authenticated
     through the bank's app.
4. **Statement cycle (kept simple).**
   - A statement is generated on the **1st of each month** (IST, SandboxClock)
     for the previous calendar month.
   - The period is IST and half-open: postings with valueDate from 00:00 IST
     on the 1st of the month, up to but not including 00:00 IST on the 1st of
     the next month.
   - Statement balance = the outstanding amount at the end of the last day of
     that month. It is computed as the sum of the account's postings before
     the period end, not from the last posting's running balance, so it
     doesn't depend on insertion order.
   - **The due date is the 20th of the month the statement is generated in.**
   - Minimum due = 5% of the statement balance or ₹200, whichever is higher,
     rounded up to the rupee. It never exceeds the statement balance.
   - If the statement balance is 0, no statement is generated.
   - The first statement is on the first 1st of the month after the card is
     issued.
5. **"To pay" and overdue.**
   - "To pay" = the latest statement balance minus card payments made since that
     statement date, never below 0.
   - If the due date has passed and the payments since the statement are less
     than the minimum due, the card is flagged **Overdue**. The customer is
     notified once per statement. `CardStatement.overdueNotifiedAt` is set by
     a conditional update, and a `CARD_OVERDUE` system audit entry is
     written.
   - **The sandbox charges no interest, late fee or GST.** The "3.5% p.m." rate
     is shown only as product information. The UI says: "Interest and late fees
     are not charged in this sandbox."
   - The card bill is never debited automatically.
6. **Pay card bill** is a Module 02 `Payment` of kind `CARD_BILL`.
   - It debits one of the customer's savings, current or salary accounts and
     credits the card account.
   - A source account that isn't a bank account gets 422
     `ACCOUNT_NOT_ELIGIBLE`. An unknown or not-owned card or account gets
     404. The customer's own debit card gets 422 `CARD_NOT_CREDIT`.
   - The quote takes the same fields as the payment, `fromAccountId`
     included.
   - It uses the same OTP and idempotency path as other payments.
   - The Module 02 seeded biller "NEXUS Credit Card" (`nexus-card`) is
     removed, from the seed constant and by a migration. Paying it would have
     sent money to the billers' system account instead of the card.
   - It doesn't count toward the ₹10,00,000 daily transfer limit, because it
     moves the customer's own money, like a transfer between their own accounts.
   - Amount options: total due, minimum due, full outstanding, or a custom
     amount from ₹1 up to the outstanding amount.
7. **Card controls** work as in ADR-0019, with three differences for credit
   cards:
   - The ATM limit is fixed at ₹0 and can't be changed.
   - The maximum daily limit for POS, online and contactless is the credit
     limit.
   - Defaults are ₹1,00,000 for POS and online and ₹10,000 for contactless, or
     the credit limit if that is lower.
8. **A customer can have only one active credit card.** It is checked at
   application and again at approval, both under the per-customer advisory
   lock (ADR-0025 §7), so two applications can't both end up issuing a card.

## Why

Giving each card its own ledger account means statements, history and limit
checks come for free from ADR-0014. Leaving out interest and fees keeps the
statement maths small and testable. It also avoids penalty-compounding
behaviour that can't be checked against a real bureau or card network.

## Advantages

- The card balance reconciles with the ledger, like any other account.
- The purchase simulator lets every card control be demonstrated.

## Disadvantages

- There is no interest on unpaid balances. Missing the minimum due has no
  financial consequence beyond the Overdue badge.
- Every Module 02 query that lists a customer's accounts must filter to
  SAVINGS, CURRENT and SALARY.
