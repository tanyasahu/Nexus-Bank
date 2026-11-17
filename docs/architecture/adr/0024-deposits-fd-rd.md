# ADR-0024: Fixed and recurring deposits — products, rates, interest, maturity, premature withdrawal

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03)

## Context

The design's Deposits screen lists:
- Regular FD (₹5,00,000 · 7.25% · 24 months · Cumulative)
- Tax Saver FD (₹1,50,000 · 7.00% · 60 months · Quarterly payout)
- Sweep FD (6.80% · 12 months · Auto-sweep)
- Recurring Deposit (₹15,000/month · 7.10% · 36 instalments)

Its tabs are My deposits, Create deposit, Deposit details and Premature
withdrawal. The admin product list shows "Regular FD — 6.25–7.25% · 7 d–10 yr"
and "Tax Saver FD — 7.00% · 5 yr lock-in". SOW §7 excludes real deposits.

## Decision

1. **Products.**
   - **Regular FD.** Tenure is 7 days to 10 years. There are two variants:
     - **Cumulative:** interest compounds quarterly and is paid at maturity.
     - **Quarterly payout:** interest is paid to the linked account each
       quarter. This variant needs a tenure of at least 6 months.
   - **Tax Saver FD.** Fixed 60-month tenure at **7.00%**.
     - Cumulative or quarterly payout.
     - **No premature withdrawal** (5-year lock-in).
     - At most ₹1,50,000 of Tax Saver principal per customer per financial year
       (1 Apr–31 Mar, IST, SandboxClock), the Section 80C ceiling the design's
       ₹1,50,000 reflects.
     - The cap is checked at quote time and again at OTP confirm, under the
       per-customer advisory lock (ADR-0025 §7). Two simultaneous openings
       can't together exceed it.
   - **Recurring Deposit.** A monthly instalment is auto-debited from the
     linked account. Tenure is 6–120 months. Interest compounds quarterly and
     is paid at maturity.
   - **Sweep FD is excluded.** It appears in Create deposit as "Not available in
     this sandbox". An auto-sweep needs two pieces:
     - a forward sweep that moves balance above a threshold into the FD
     - a reverse sweep that breaks FD units when a payment needs funds
     The reverse sweep would have to run inside Module 02's balance check for
     every payment, transfer, UPI, bill and EMI path. That's a cross-cutting
     change to tested money paths, for one product, and it isn't worth the
     risk. A "minimal" sweep without the reverse half would not be a sweep.
2. **Rate slabs** (Regular FD by total days; RD by months). The 7.25%, 7.10%,
   the 6.25% floor and the 10-year cap come from the design. The intermediate
   slabs are derived to fit the design's 6.25–7.25% range.

   | Tenure | Regular FD | RD |
   |---|---|---|
   | 7–45 days | 6.25% | — |
   | 46–179 days | 6.50% | — |
   | 180 days – < 1 year (6–11 months for RD) | 6.75% | 6.75% |
   | 1 year – < 2 years (12–23 months) | 7.00% | 7.00% |
   | 2 years – < 3 years (24–35 months) | **7.25%** | 7.25% |
   | 3 years – 10 years (36–120 months) | 7.10% | **7.10%** |

   - No senior-citizen extra rate. The design doesn't show one.
   - The rate is fixed when the deposit opens.
3. **Minimums.**
   - Regular FD: ₹10,000.
   - Tax Saver FD: ₹10,000.
   - RD: ₹500/month, in multiples of ₹100, up to ₹1,00,000/month.
   - There is no FD maximum beyond the funding account's available balance.
4. **Funding.**
   - Opening a deposit requires an OTP. Money moves from an own savings,
     current or salary account through the ledger into a per-deposit ledger
     `Account` of type `DEPOSIT`.
   - The RD's first instalment is collected when it opens.
   - Funding is own money, so it doesn't count toward the ₹10,00,000 daily
     transfer limit.
   - The DEPOSIT ledger account's number is `DP-` + the deposit number. It is
     non-numeric, so it can't be typed in as a payee.
   - DEPOSIT accounts are not bank accounts (ADR-0025 §1). They are left out
     of My Accounts, payee lookup, and payment and schedule sources.
   - They are **included** in total relationship value for the tier
     calculation (ADR-0016 §2 anticipated this). The overview reports them as
     `depositsPaise`, and relationship value = bank balances + deposits,
     matching the design's "Deposits (FD + RD)" and "Total relationship
     value" tiles.
5. **Interest.**
   - **Accrual.** Interest accrues daily in milli-paise, using one pure
     function that the scheduler job, the projection and the premature
     recomputation all share:
     `dayAccrualMilliPaise(balance, rateBps) = floor(balance × rateBps / 3650)`.
     That is balance × rate × 1000 ÷ (10000 × 365), **floored per day**.
     - It runs for each IST business date d with openedOn ≤ d < maturityDate.
     - The year always has 365 days, leap years included.
     - The arithmetic matches Module 02's savings formula
       (`accrueMilliPaise`), but Module 02 multiplies by the number of days
       in a span and floors once, and it uses UTC days. Module 02 is
       unchanged; deposits use the per-day function so that the job and the
       projection agree day by day.
   - **The balance a day accrues on.** `balance(d)` = the sum of the deposit
     account's postings with valueDate before 00:00 IST on d + 1. It is
     computed from the postings themselves, not from a cached balance.
   - **Quarter ends.** On calendar quarter ends (31 Mar, 30 Jun, 30 Sep, 31 Dec,
     matching ADR-0016 §1), floor(accrued/1000) paise is posted from
     `INTEREST_EXPENSE`, and the remainder is kept for the next quarter:
     - cumulative deposits and RDs: posted **into the deposit account**
       (compounding)
     - payout deposits: posted **to the linked account**
     - The posting's valueDate is **00:00 IST on the day after the quarter
       end**. Capitalised interest therefore starts earning on the first day
       of the next quarter, in both the job and the projection.
     - The post and the accrual cursor (`accruedMilliPaise`,
       `lastAccruedOn`) are saved in the same transaction, so re-running the
       job never posts twice.
   - **Why the job and the projection agree.** The job accrues only days
     before today. Apart from its own quarter-end capitalisations (posted in
     day order), every posting to a deposit account is dated the moment it
     happens. So by the time the job accrues a day, that day's balance can no
     longer change.
   - **Projected maturity value** uses the same day-by-day function and the
     same valueDate rule.
     - For a cumulative FD, or an RD whose instalments were all collected on
       their due dates, the amount quoted at opening is exactly what is paid
       at maturity, to the paisa.
     - An RD instalment collected late (after a failure or a skipped day)
       starts earning from its actual collection date. That RD pays the
       interest actually earned, which is less than the quote.
     - For a quarterly-payout deposit the projected maturity value is the
       principal, because interest has been paid out along the way. The quote
       shows the projected payouts separately.
   - Example (test fixture): ₹1,00,000 Regular FD at 7.00%, 15 Jan 2026 →
     15 Jan 2027.
     - Cumulative: matures at ₹1,07,190.01.
     - Quarterly payout: matures at ₹1,00,000. Payouts are ₹1,457.53,
       ₹1,745.20, ₹1,764.39, ₹1,764.38, and ₹268.49 at maturity.
6. **Maturity.**
   - On the maturity date the scheduler:
     1. posts any remaining accrued interest (to the deposit, or to the linked
        account for a payout deposit)
     2. moves the full deposit balance to the linked account
     3. marks the deposit MATURED and **closes its DEPOSIT ledger account**,
        after which the ledger rejects any further posting to it
   - All three happen in one transaction, after locking the deposit row and
     re-checking that it is still ACTIVE.
   - There is no auto-renewal.
7. **RD instalments.**
   - Instalments are due monthly on the opening day of the month. If the
     deposit opened on the 29th, 30th or 31st, they fall on the 28th instead.
   - A failed instalment (insufficient funds) is recorded, the customer is
     notified, and it is retried every day until it is paid or the RD matures.
   - There is no penalty. Instalments still unpaid at maturity are forfeited:
     the RD matures with what was actually paid in.
8. **Premature withdrawal** (Regular FD and RD; never Tax Saver).
   - The whole deposit is closed. Partial withdrawal is not allowed. It
     requires an OTP.
   - It is available only **before the maturity date**. On or after the
     maturity date it is refused with `INVALID_STATE`, because maturity pays
     the full value automatically. Confirm re-checks this, and that the
     deposit is ACTIVE, under the deposit row lock.
   - **Interest is recalculated** over the period the deposit was actually
     held:
     - rate = the slab rate for the period held, **minus 1.00%**, never below
       0. The design shows no penalty figure; 1% is the common Indian bank
       practice.
     - For an FD, the slab is the FD day slab for the days held.
     - For an RD held 6 months or more, it is the RD month slab for the
       months held. **For an RD held under 6 months, it is the FD day slab
       for the days held** (6.25% for 7–45 days, 6.50% for 46–179 days),
       because the RD table starts at 6 months.
     - The same daily and quarterly-compounding function as in point 5 is used.
     - If the deposit was held for less than 7 days, no interest is paid.
   - **Payout** = the principal actually paid in + the recalculated interest −
     interest already credited or paid out.
     - If interest was over-credited, the excess is debited back to
       `INTEREST_EXPENSE` from the deposit account before the rest is released.
   - The DEPOSIT ledger account is closed in the same transaction.
   - A quote endpoint shows the exact amount for today before the customer
     confirms.
   - **Concurrency.** Every deposit mutation (RD collection, accrual,
     maturity, premature withdrawal) locks the deposit row first, then the
     instalment, then the accounts, and re-checks the statuses before posting
     (ADR-0025 §7). If an RD instalment collection and a premature withdrawal
     race, either the instalment is collected and included in the payout, or
     the deposit closes first and the instalment is forfeited without being
     debited.

## Why

- Rates, products and the lock-in come from the design.
- Using a per-deposit ledger account keeps every rupee of principal and
  interest reconcilable (ADR-0014).
- Reusing the savings-interest arithmetic means one well-tested accrual
  algorithm.

## Advantages

- The maturity value shown at opening is exactly what is paid, for every FD
  and for every RD whose instalments are all collected on their due dates.
- Deposits count toward the relationship tier with no special-case code.

## Disadvantages

- Sweep FD is not built. It is the one designed product not delivered in
  Module 03.
- Interest is compounded on calendar quarters, not on each deposit's own
  quarters from its opening date, so a deposit's first quarter is short. This
  is documented, not hidden.
