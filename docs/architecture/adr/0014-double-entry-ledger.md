# ADR-0014: All money moves through a double-entry ledger in integer paise

- Status: Accepted
- Date: 2026-11-17
- Module: Banking (Module 02); applies to every module that moves money

## Context

Even in a sandbox, the demo moves money between accounts. The worst class of
bug in banking software is balances that don't reconcile. (Architect's decision,
not an owner question — the alternative is not acceptable for a bank.)

## Decision

- **Amounts are integers in paise** (`BigInt`). Never floats, never decimal
  rupees in storage or arithmetic. Formatting to ₹ happens only in the UI.
- **Double-entry:** every money movement is a `JournalEntry` with two or more
  `LedgerPosting` lines summing to zero. A transfer debits the sender and
  credits the receiver (or the simulated external-bank account); a fee is a
  separate posting to a fee-income account.
- **Balance = sum of postings.** A cached `balance` column exists for fast reads
  but is only ever updated in the same database transaction as the postings,
  with the account row locked (`SELECT ... FOR UPDATE`), so two concurrent
  transfers can't spend the same money.
- **Postings are immutable.** Corrections are reversing entries, never edits or
  deletes (same principle as the audit log, ADR-0005).
- **Idempotency key on every money-moving request** (transfers, scheduled runs):
  a retry returns the original result instead of moving money twice. Pulled
  forward from the pre-production checklist §3 — for money it's correctness,
  not hardening.
- System accounts: sandbox funding (ADR-0011), simulated external banks
  (ADR-0015), fee income.

## Why

Ledger correctness is core functionality. Retrofitting a ledger onto
`balance += amount` code later is a rewrite.

## Advantages

- Balances always reconcile; any balance can be recomputed from postings.
- Immutable history of every rupee — the basis for statements and audit.
- Safe under concurrency and retries from day one.

## Disadvantages

- More tables and code than a simple balance column.
- Every money feature (fees, interest, EMIs, card spends) must be modelled as
  journal entries — each feature takes longer to build.
