# ADR-0019: Debit cards for every account, card controls, block/replace, PIN

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03)

## Context

The design's Cards screen ("2 debit cards · 1 credit card") shows a debit card
linked to each account ("Platinum Debit Card · Linked to Savings 4821",
"Business Debit Card · Linked to Current 7730"). Its tabs are My cards, Card
details, Controls & limits, Block / replace, Change PIN and Apply for a card.
SOW §7 excludes actual card issuance and card-network processing. The SOW
doesn't say how a customer gets a debit card, which controls exist, or how PINs
are handled.

## Decision

1. **Automatic debit card per account.**
   - Every SAVINGS and SALARY account gets a *Platinum Debit Card*.
   - Every CURRENT account gets a *Business Debit Card*.
   - The card is issued when the account opens (event `account.opened`).
   - A startup backfill issues cards to existing accounts that have none, and
     `GET /cards` also self-heals.
   - All three paths are idempotent: an account has at most one non-blocked
     debit card.
2. **Sandbox card numbers.**
   - **Only the last four digits exist.** The system generates 4 random
     digits as `panLast4` and stores nothing else: no full number, no hash,
     no fingerprint.
   - No full number is ever generated, even in memory, because nothing uses
     one. There is no card network, no "show number" feature and no CVV. A
     fingerprint of a number nobody holds would add sensitive-looking data
     with no purpose.
   - The last four digits are regenerated if they equal those of another
     non-blocked card of the same customer, so the tiles can be told apart.
     They don't need to be globally unique.
   - The network is shown as **SANDBOX**.
   - Everywhere it appears, the number is shown as `•••• •••• •••• 4417`.
   - Expiry is the issue month plus 5 years. The cardholder name is the
     customer's name in capitals.
3. **Controls** (Controls & limits tab). Changes take effect immediately and
   need no OTP.
   - **Lock / unlock:** a temporary, reversible lock, shown as "Locked by you".
   - **Channel toggles:** online, international and contactless. Defaults are
     online ON, international OFF and contactless ON. ATM and in-store (POS)
     are always enabled while the card is active.
   - **Per-channel daily limits.** Defaults and maximums for debit cards:

     | Channel | Default | Max |
     |---|---|---|
     | ATM | ₹50,000 | ₹1,00,000 |
     | In-store (POS) | ₹1,00,000 | ₹5,00,000 |
     | Online | ₹1,00,000 | ₹5,00,000 |
     | Contactless | ₹10,000 | ₹50,000 (and at most ₹5,000 per transaction) |

   - Limits are set in steps of ₹1,000. A limit of ₹0 is allowed and means the
     channel is blocked. "Daily" means the IST date on the SandboxClock.
   - **Daily usage belongs to the account, not the card.** It is the sum of
     approved purchases per channel per IST day across every card on the
     same account: the linked bank account for debit cards, the CREDIT_CARD
     ledger account for credit cards. Blocking and replacing a card therefore
     doesn't reset the day's usage. Otherwise a replacement would double the
     daily limit.
   - The usage sum is read inside the purchase transaction after the card row
     is locked (`FOR UPDATE`), so two simultaneous purchases can't both fit
     under the limit (technical-design §7).
4. **Block and replace** is permanent. It needs no OTP, because blocking must
   be quick.
   - Reasons: LOST, STOLEN, DAMAGED.
   - The old card becomes BLOCKED, which is final.
   - In the same transaction a replacement card is issued with new last four
     digits and a new expiry. It keeps the old card's controls, limits, linked
     account and the day's usage so far. Replacement is free.
   - For credit cards, the replacement keeps the same credit-card ledger
     account, so the outstanding amount and statements carry over.
5. **Change PIN** is simulated and OTP-gated. The customer requests an OTP, then
   enters the OTP, a new 4-digit PIN and the PIN again to confirm.
   - **We store nothing about the PIN, not even a hash.** We only record
     `pinSetAt`.
   - Why nothing: no part of the system ever checks a PIN. There is no ATM or
     card terminal, and the simulated purchase (ADR-0020) doesn't ask for one,
     so a stored hash would never be read. A 4-digit PIN has only 10,000
     possible values, so any hash of it, salted or not, can be brute-forced in
     milliseconds. Storing one would add sensitive data without adding any
     protection.
   - The PIN is still validated so the flow feels real: exactly 4 digits, not
     all the same digit, not a straight sequence (1234 or 4321), and both
     entries match.
6. **Credit cards come only through an application** (ADR-0021). They are never
   issued automatically.

## Why

The design shows a debit card on every account and treats PIN changes and
controls as everyday self-service. Issuing cards automatically is the only way
the "Linked to Savings 4821" card can exist without a branch process. The
choices about card numbers and PINs keep the module clearly on the simulated
side of SOW §7.

## Advantages

- Every customer has a working debit card from day one. Controls take effect
  immediately when a purchase is simulated, so the demo works end to end.
- No sensitive card data is stored, so a database leak exposes nothing usable.
  Only four digits per card exist.

## Disadvantages

- Module 02 has to emit `account.opened`, a small change in AccountsService.
- Because nothing about the PIN is stored, "Change PIN" can't detect that the
  customer reused the old PIN. That's acceptable for a sandbox, and the
  pre-production security checklist would revisit it.
