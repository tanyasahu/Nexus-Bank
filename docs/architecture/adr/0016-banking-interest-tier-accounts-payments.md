# ADR-0016: Interest accrual, tiers and RMs, extra accounts, bills and UPI

- Status: Accepted
- Date: 2026-11-17
- Module: Banking (Module 02)

## Decisions (owner's choices)

1. **Savings interest is simulated for real.** Interest accrues daily on the
   end-of-day balance at the account's rate (savings 3.50% p.a.) and is
   credited quarterly (31 Mar, 30 Jun, 30 Sep, 31 Dec) as a ledger entry from an
   interest-expense system account (ADR-0014). The same in-process scheduler
   that runs recurring transfers (ADR-0015) runs accrual. A test/admin hook can
   fast-forward the clock to trigger a credit.
2. **Relationship tier by balance; RM from a seeded list.** Tier is computed
   from total relationship value (sum of the customer's account balances, and
   later deposits/investments): Classic < ₹10,00,000; Privilege ≥ ₹10,00,000;
   Wealth ≥ ₹50,00,000. Each customer is assigned a sandbox Relationship
   Manager from a seeded list at activation (round-robin). "Call" shows the
   RM's sandbox number — no call is placed.
3. **Customers can open extra accounts instantly.** Activated customers open
   additional savings, current or salary accounts with no new KYC and a ₹0
   balance; they fund them by transferring from their own accounts. Current
   accounts carry the designed ₹2,00,000 overdraft limit (balance may go to
   −₹2,00,000). NRI accounts are shown but marked "requires branch visit"
   (sandbox), since NRI status needs documents we don't collect.
4. **Bill pay and UPI are in Module 02.** Bill payments go to simulated billers
   (electricity, mobile, broadband, gas, water, DTH, credit card) with a
   sandbox bill amount; UPI payments go to a UPI ID (`name@nxbk` resolves to a
   NEXUS customer; any other handle is a simulated external payee). Both post
   through the ledger and the same limits as transfers (ADR-0015). No real
   BBPS/NPCI connection (SOW §7).

## Why

Owner's choices; each matches what the design shows on the dashboard, account
and payments screens.

## Advantages

- Account pages show real, reconciling interest figures.
- Tier and RM make the design's dashboard header and sidebar real.
- Dashboard quick actions (Send money, Pay bills, Scan UPI, Open deposit) all
  work, except Open deposit (Module 2 of the build order — cards/loans/deposits).

## Disadvantages

- Scheduler correctness (dates, quarter ends, leap years) needs careful tests.
- Overdraft introduces negative balances; every balance check must use
  "available = balance + overdraft limit − holds", not just balance.
- Tier changes as balances move — the header can change between visits.
