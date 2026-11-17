---
name: new-adr
description: Create a new Architecture Decision Record in docs/architecture/adr/ for NEXUS BANK. Use whenever a non-obvious decision is about to be made that isn't directly derivable from the SOW or UI reference.
---

# Create a new ADR

1. Check `docs/architecture/adr/` for an existing ADR covering this
   decision already — don't duplicate or silently contradict one. If one
   exists but needs revising, mark it superseded rather than deleting it.
2. Find the next sequence number (`000N-`).
3. Ask the user for the decision if it requires their judgment call (not
   every ADR needs this — some are purely technical with one obviously
   correct answer given the SOW/existing ADRs).
4. Write the file as `docs/architecture/adr/000N-short-slug.md` using
   this structure (matches existing ADRs in this repo):

```markdown
# ADR-000N: <decision in one line>

- Status: Accepted
- Date: <today, YYYY-MM-DD>
- Module: <module name>

## Context
<What question forced this decision. Cite the business-requirements.md
open question number or technical gap that prompted it.>

## Decision
<The decision, stated precisely enough to implement from.>

## Why
<The reasoning given, in plain terms.>

## Advantages
<Concrete benefits.>

## Disadvantages
<Concrete costs/risks — every decision has at least one; if you can't
name one, you haven't thought about it enough.>

## Related
<Links to other ADRs or doc sections, using [[relative-path]] or
Markdown links.>
```

5. If the ADR resolves an open question tracked in a module's
   `business-requirements.md`, update that doc's "Resolved decisions"
   table (create the section if it doesn't exist yet, following the
   pattern in `docs/modules/customer-identity/business-requirements.md`
   §11).
