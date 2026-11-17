---
description: Append a dated entry to .claude/memory/session-log.md summarizing this session's progress, in-progress work, blockers, and any decisions still needing an ADR.
---

Review this session's work in the NEXUS BANK project and append a new
dated entry (today's date) to the top... actually, append at the **end**
of `.claude/memory/session-log.md`, following the exact structure of the
existing entries (Done / In progress / Still open / blockers). Be terse —
this file is read in full at the start of every future session. Do not
rewrite or delete prior entries.

If anything done this session resolved an open question without a
written ADR, write the ADR now (see the `new-adr` skill) rather than
just noting it in memory — memory is for continuity, ADRs are the
permanent record.
