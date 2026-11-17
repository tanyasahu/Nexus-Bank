# ADR-0023: Loans — products, pricing, disbursal, EMI collection, foreclosure

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03)

## Context

The design's Loan marketplace lists four products. It also shows a pre-approved
personal loan "up to ₹12,00,000 · from 10.49% p.a.", the tabs EMI & eligibility,
Apply, Track application, Loan details and Payment history, and dashboard
widgets ("24% paid · next EMI 42,860 on 15 Nov"). SOW §7 excludes real loan
approval and disbursal.

## Decision

1. **Products.** Rates, maximums, tenures and fees are taken word for word from
   the design. Minimums are derived.

   | Code | Product | Rate from | Max amount | Min amount | Tenure | Processing fee |
   |---|---|---|---|---|---|---|
   | PL | Personal Loan | 10.49% | ₹40,00,000 | ₹50,000 | 12–72 months | 1% of principal ("up to 1%") |
   | HL | Home Loan | 8.35% | ₹10,00,00,000 | ₹5,00,000 | 12–360 months ("up to 30 years") | 0.35% of principal |
   | VL | Vehicle Loan | 8.90% | ₹1,00,00,000 | ₹1,00,000 | 12–84 months ("up to 7 years") | ₹4,999 flat |
   | ED | Education Loan | 9.25% | ₹1,50,00,000 | ₹50,000 | 12–180 months ("up to 15 years") | Nil |

   - Tenure is any whole number of months within the range.
   - Amounts are whole rupees.
   - Fee results are rounded half-up to the paisa.
2. **Pricing is fixed and depends on the sandbox score (ADR-0022).**
   - The offered rate is the product's "rate from" plus a spread:

     | Sandbox score | Spread |
     |---|---|
     | ≥ 800 | +0.00% |
     | 750–799 | +0.50% |
     | 700–749 | +1.25% |
     | < 700 | +2.00% |

   - There is no separate rate cap. The highest personal loan rate this table
     can produce is 10.49% + 2.00% = 12.49%. That is already inside the admin
     design's "10.49–16%" range, so a 16% cap would never apply. (The first
     draft had one; it was dropped as dead code.)
   - The rate is fixed when the application is submitted and does not change
     for the life of the loan. There are no floating rates.
3. **Pre-approved personal loan (instant, ADR-0021 §4).**

   | Sandbox score | Offer |
   |---|---|
   | ≥ 750 | Up to ₹12,00,000 at 10.49% |
   | 700–749 | Up to ₹5,00,000 at 11.74% |
   | < 700 | No offer; the banner is hidden |

   - The amount is from ₹50,000 (the personal loan minimum) up to the offer.
     Tenure is 12–72 months.
   - The processing fee is 1%.
   - The offer is unavailable while the customer has an active pre-approved
     loan. This is checked again at OTP confirm, under the per-customer
     advisory lock (ADR-0025 §7), so two confirms can't both disburse.
   - The customer confirms with an OTP.
4. **Disbursal.**
   - On approval, in the same transaction:
     - post principal from the `LOAN_FUNDING` system account to the
       customer's chosen savings, current or salary account
     - post the processing fee from that account to `FEE_INCOME`
   - Both postings belong to one journal entry, so the account shows the
     principal credit and the fee debit together.
   - The fee needs no special treatment. The ledger checks funds on each
     account's **net** movement within an entry. For the disbursal account
     that is principal − fee, which is always positive, so the normal check
     passes even if the account started at ₹0. There is no "allow negative"
     flag.
   - Outstanding principal is tracked on the `Loan` row and updated in the same
     transaction as every posting. It always equals the principal disbursed
     minus the principal repaid.
5. **EMI** uses the reducing-balance formula.
   - EMI = P·r·(1+r)^n / ((1+r)^n − 1), where r = annual rate ÷ 12. It is
     computed exactly (rational arithmetic, no floating point) and **rounded
     up to the next whole rupee**.
   - Each month, interest = outstanding × r, rounded half-up to the paisa
     using integer arithmetic. Principal = EMI − interest.
   - The final instalment pays off the exact remaining principal plus that
     month's interest.
   - The full schedule is generated at disbursal, stored, and shown as the
     amortisation table.
   - **Reference values** (test fixture): ₹6,00,000 at 10.49% for 36 months.
     - EMI ₹19,499 (exact value ₹19,498.637…)
     - first instalment: interest ₹5,245.00, principal ₹14,254.00
     - last instalment ₹19,483.71
     - total interest ₹1,01,948.71; total payable ₹7,01,948.71
   - **Eligibility** uses the same EMI function. The maximum eligible amount
     starts from the annuity value of the customer's spare EMI capacity
     (50% of income − existing EMIs). It then steps down ₹1 at a time until
     the rounded-up EMI fits that capacity, so the offered amount never
     produces an EMI above it.
6. **EMI date.**
   - The EMI falls on the disbursal date's day of the month. If that day is the
     29th, 30th or 31st, it falls on the 28th instead.
   - The first EMI is one month after disbursal.
   - EMIs are auto-debited from the disbursal account by the SandboxClock
     scheduler on the due date (IST). The collection job runs before Module
     02's scheduled transfers on the same day.
   - Education loans have no moratorium. The design's "moratorium during course
     + 1 year" is shown as product text only, and EMIs start the next month.
     This is a deliberate simplification.
7. **Failed EMI.** A failure is when available balance < EMI.
   - The attempt is recorded as FAILED with `INSUFFICIENT_FUNDS` and the
     customer is notified.
   - The instalment becomes OVERDUE and is retried every following day until it
     is paid.
   - EMIs are all-or-nothing. There are no partial collections.
   - Overdue instalments are collected oldest first, and each instalment is
     collected on its own.
   - **There is no penalty interest, bounce charge or compounding.** The loan
     shows an "Overdue" badge while any instalment is overdue.
8. **Prepayment and foreclosure.** **Foreclosure only. Part-prepayment is not
   supported.**
   - The customer can foreclose at any time, from any of their own
     savings, current or salary accounts. It requires an OTP.
   - Amount = outstanding principal
     + the interest portion of **every instalment not yet PAID whose due date
       is on or before today**. That covers OVERDUE instalments, and also a
       SCHEDULED instalment due today that the scheduler hasn't collected
       yet.
     + broken-period interest: outstanding × annual rate × days ÷ 365,
       rounded half-up, where days = today − the latest due date on or before
       today (of any instalment, whatever its status), or − the disbursal
       date if no due date has passed.

     The principal portions of due-but-unpaid instalments are already part
     of the outstanding principal.
   - Examples with the §5 loan (disbursed 15 Jan, EMI on the 15th):
     - 16 Jan: ₹6,00,172.44
     - 25 Feb, with EMI 1 paid: ₹5,87,429.42
     - 25 Feb, with EMI 1 overdue: ₹6,06,969.38
   - **There is no foreclosure fee.**
   - Remaining instalments become CANCELLED and the loan becomes CLOSED.
   - A quote endpoint returns the exact amount for today. The confirm step
     locks the loan, re-checks that it is ACTIVE, and recomputes the amount
     under that lock.
   - **Concurrency.** Every loan mutation (EMI collection, foreclosure)
     locks the loan row first, then its instalments, then the accounts, and
     re-checks the statuses before posting (ADR-0025 §7). If an EMI and a
     foreclosure race, one goes first and the other sees its result: the
     foreclosure total excludes an EMI that was just collected, or the EMI
     job skips a loan that was just closed.
9. **Limits.** There is no cap on the number of active loans. The FOIR rule in
   the auto-recommendation (ADR-0021) is the brake. Open-application rules are
   in ADR-0021 §6.

## Why

- Taking every figure from the design keeps the marketplace honest.
- Pricing from the score gives the "EMI & eligibility" tab real, deterministic
  numbers.
- Foreclosure-only is the simplest consistent rule. One formula, already
  needed for the quote, covers it. Part-prepayment would mean regenerating the
  schedule, which adds complexity with little demo value.

## Advantages

- The amortisation schedule is exact, stored and reproducible. EMI totals
  reconcile to the paisa.
- Failure handling has no compounding logic to get wrong.

## Disadvantages

- No part-prepayment, no moratorium, no floating rate and no penalties. These
  are simplifications compared with a real lender.
- `LOAN_FUNDING` goes deeply negative. That's expected for a sandbox system
  account (ADR-0014).
