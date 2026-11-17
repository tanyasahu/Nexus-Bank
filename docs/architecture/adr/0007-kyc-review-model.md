# ADR-0007: KYC review = simulated auto-checks feeding a manual admin queue

- Status: Accepted
- Date: 2026-11-17
- Module: Customer Identity, Registration & Authentication (Module 01)

## Context

Open question #10: does the admin KYC review screen show granular
machine-style flags (face-match %, document mismatch) as depicted in the
visual design, or a simpler manual approve/reject checklist? This was
ambiguous because the SOW says "simulated KYC" (implying simple/fake) while
the visual design's admin console (`KYC & Compliance` queue, page ~27 of
the UI reference) shows real-looking auto-check scoring like "4 of 5
passed," "Face match 71% (below 80%)," "Name mismatch PAN vs Aadhaar."

## Decision

Confirmed by direct inspection of the UI reference, not a guess: build it
as depicted. Each KYC submission is scored against a small fixed set of
**simulated** automated checks (e.g., name-match, document-format,
face-match-percentage — all computed from sample/fake data or simple
deterministic rules, never a real verification API per SOW §7). The
results (`N of 5 passed`, plus specific failure reasons) are shown to the
admin as context, but the admin still makes the final
approve/reject/request-info decision manually. The queue lists "reason in
queue" (e.g., "GST address differs," "Face match 71% (below 80%)") derived
from these simulated checks.

## Why

The UI reference is itself a primary source for this module — when it
unambiguously depicts a feature, that settles an open question rather than
leaving it open, as long as it doesn't contradict the SOW's "simulated,
no real verification" constraint. It doesn't: simulated auto-checks are
still simulated, not a real verification integration.

## Advantages

- Delivers the realistic demo experience the design was clearly built for.
- Keeps the human-in-the-loop requirement (SOW/Decision 2) fully intact —
  auto-checks inform, never auto-decide.

## Disadvantages

- More implementation work than a plain checklist: need a small rules
  engine (even if simplistic/deterministic) to produce per-submission
  check results, plus UI to render them.
- Risk of the "simulated" auto-checks being mistaken for real verification
  by someone unfamiliar with Phase 1 scope — must be labeled clearly
  internally (e.g., code/comments say "simulated", never "verified").

## Related

- [[../../modules/customer-identity/business-requirements.md]] §9.10 (now resolved)
