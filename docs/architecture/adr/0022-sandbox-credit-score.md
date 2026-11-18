# ADR-0022: Deterministic sandbox credit score ("CIBIL" in the design)

- Status: Accepted — architect's default, owner to review (ADR-0018 §3)
- Date: 2026-11-18
- Module: Cards, Loans, Deposits (Module 03)

## Context

The design shows "CIBIL 784" in the Loans header and a CIBIL column in loan
operations. SOW §7 excludes credit-bureau checks.

## Decision

- **Formula.** `score = 650 + (uint32_be(first 4 bytes of SHA-256("nexus-sandbox-score:" + customerId)) mod 201)`.
  - Scores range from 650 to 850 inclusive.
  - The score is computed when needed, never stored, and never changes for a
    given customer.
- **Label.** The score is shown everywhere as **"Sandbox score 784"**.
  - Its tooltip reads: "A simulated credit score for this demo. No credit
    bureau was contacted."
  - The UI never uses the word "CIBIL". It is a real credit bureau's trademark
    and would suggest a real check took place.
- **Uses.** The score feeds the auto-recommendation (ADR-0021), loan pricing,
  and the pre-approved loan offer (ADR-0023).
- **Testing.** Tests pick customers with known scores using the pure helper
  `sandboxScore(customerId)`. It is exported for use in test fixtures.

## Why

A score derived from the customer id:
- is stable, because it never changes for a customer
- needs no storage
- can't be gamed through the UI
- can't be mistaken for a real bureau check

## Advantages

- Deterministic and reproducible, with no external call.

## Disadvantages

- A customer can't improve their score. A demo that needs a particular score
  band has to use a customer whose id hashes into that band.
- The label departs from the design's "CIBIL" on purpose.
