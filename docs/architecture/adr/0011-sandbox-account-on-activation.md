# ADR-0011: Activation opens one sandbox savings account with a seeded balance

- Status: Accepted
- Date: 2026-11-17
- Module: Banking (Module 02)

## Decision (owner's choice)

When `Customer.activated` flips to true (ADR-0002), the system opens **one
savings account** for that customer, credits a **₹1,00,000 sandbox opening
balance**, and posts a few sample transactions so the dashboard isn't empty.
All of it goes through the ledger (ADR-0014) as normal postings from a sandbox
funding account — never by writing a balance directly.

Account opening is triggered from the single activation-recompute path (Module
01 technical design §3), so it runs once per activation and is idempotent:
re-activation never opens a second account.

## Why

A newly activated customer must see a working dashboard and be able to try a
transfer immediately; an empty ₹0 account makes the demo dead on arrival.

## Advantages

- Every new customer can try transfers right away.
- Opening money flows through the same ledger as everything else, so balances
  always reconcile.

## Disadvantages

- Sandbox money is created from a funding account; reports must exclude system
  accounts from customer totals.
- Customers can't choose the account type at onboarding (current/salary accounts
  come later via "Open new account").
