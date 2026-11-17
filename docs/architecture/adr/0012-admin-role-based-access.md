# ADR-0012: Admin console uses real role-based access control

- Status: Accepted
- Date: 2026-11-17
- Module: Admin Portal (cross-cutting)

## Decision (owner's choice)

Admins have one or more roles, matching the design's "Users, roles &
permissions" screen: **Operations Manager, Compliance Officer, Credit Manager,
Product Manager, IAM Administrator**. Each role grants named permissions (e.g.
`kyc.review`, `loans.approve`, `products.publish`, `users.manage`). The backend
enforces permissions per route; the console hides menus and actions the admin
lacks. Example: only a Compliance Officer can approve KYC.

Admin *identity* stays simulated in Phase 1 (choose an admin user at sign-in, no
password — see pre-production checklist §1). The *permission model* is real and
server-enforced, so moving to Keycloak roles later changes only where roles come
from, not the checks.

## Why

The design is built around distinct operational roles, and banking operations
need separation of duties (whoever approves a loan should not also manage user
permissions).

## Advantages

- Matches the design's per-role headers ("Compliance Officer · Neha Kulkarni").
- Separation of duties from day one; the audit log records person and role.

## Disadvantages

- Replaces the current free-text `x-admin-id` stub; Module 01's admin KYC routes
  must move onto the permission check.
- Seeding and managing roles adds setup and test fixtures.
