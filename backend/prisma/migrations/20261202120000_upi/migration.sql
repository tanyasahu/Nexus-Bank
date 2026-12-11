-- CreateEnum
CREATE TYPE "UpiSource" AS ENUM ('MANUAL', 'QR', 'COLLECT');

-- CreateEnum
CREATE TYPE "CollectStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE 'UPI_PIN';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PaymentStatus" ADD VALUE 'AWAITING_PIN';
ALTER TYPE "PaymentStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "PaymentStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "PaymentStatus" ADD VALUE 'REVERSED';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "collectRequestId" TEXT,
ADD COLUMN     "payerHandle" TEXT,
ADD COLUMN     "pinExpiresAt" TIMESTAMP(3),
ADD COLUMN     "reversalJournalEntryId" TEXT,
ADD COLUMN     "simOutcome" TEXT,
ADD COLUMN     "upiRef" TEXT,
ADD COLUMN     "upiSource" "UpiSource";

-- CreateTable
CREATE TABLE "upi_handles" (
    "id" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "upi_handles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upi_pins" (
    "accountId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "setAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "upi_pins_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "upi_merchants" (
    "handle" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,

    CONSTRAINT "upi_merchants_pkey" PRIMARY KEY ("handle")
);

-- CreateTable
CREATE TABLE "upi_collect_requests" (
    "id" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "requesterHandle" TEXT NOT NULL,
    "payerId" TEXT NOT NULL,
    "payerHandle" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "note" TEXT,
    "status" "CollectStatus" NOT NULL DEFAULT 'PENDING',
    "paymentId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "upi_collect_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upi_flagged_handles" (
    "handle" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "upi_flagged_handles_pkey" PRIMARY KEY ("handle")
);

-- CreateIndex
CREATE UNIQUE INDEX "upi_handles_handle_key" ON "upi_handles"("handle");

-- CreateIndex
CREATE INDEX "upi_handles_customerId_idx" ON "upi_handles"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "upi_collect_requests_paymentId_key" ON "upi_collect_requests"("paymentId");

-- CreateIndex
CREATE INDEX "upi_collect_requests_payerId_status_idx" ON "upi_collect_requests"("payerId", "status");

-- CreateIndex
CREATE INDEX "upi_collect_requests_requesterId_createdAt_idx" ON "upi_collect_requests"("requesterId", "createdAt");

-- CreateIndex
CREATE INDEX "upi_collect_requests_status_expiresAt_idx" ON "upi_collect_requests"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "upi_collect_requests_requesterId_idempotencyKey_key" ON "upi_collect_requests"("requesterId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "payments_upiRef_key" ON "payments"("upiRef");

-- CreateIndex
CREATE INDEX "payments_collectRequestId_idx" ON "payments"("collectRequestId");

-- CreateIndex
CREATE INDEX "payments_status_pinExpiresAt_idx" ON "payments"("status", "pinExpiresAt");


-- ---------------------------------------------------------------------------
-- Module 08 data (upi technical-design §2). Hand-written; nothing below uses
-- the enum values added above (they can't be used in the same transaction).

-- Backfill: every activated customer gets two handles on their primary bank
-- account (ADR-0044 §1): the existing name handle (Customer.upiId, primary)
-- and <10-digit mobile>@nxbk.
INSERT INTO "upi_handles" ("id", "handle", "customerId", "accountId", "kind", "isPrimary")
SELECT gen_random_uuid()::text, lower(c."upiId"), c."id", a."id", 'NAME', true
FROM "customers" c
JOIN LATERAL (
  SELECT x."id" FROM "accounts" x
  WHERE x."customerId" = c."id" AND x."status" = 'ACTIVE' AND x."type" IN ('SAVINGS', 'CURRENT', 'SALARY')
  ORDER BY x."isPrimary" DESC, (x."type" = 'SAVINGS') DESC, x."openedAt" ASC
  LIMIT 1
) a ON true
WHERE c."activated" = true AND c."upiId" IS NOT NULL
ON CONFLICT ("handle") DO NOTHING;

INSERT INTO "upi_handles" ("id", "handle", "customerId", "accountId", "kind", "isPrimary")
SELECT gen_random_uuid()::text, c."mobile" || '@nxbk', c."id", a."id", 'MOBILE', false
FROM "customers" c
JOIN LATERAL (
  SELECT x."id" FROM "accounts" x
  WHERE x."customerId" = c."id" AND x."status" = 'ACTIVE' AND x."type" IN ('SAVINGS', 'CURRENT', 'SALARY')
  ORDER BY x."isPrimary" DESC, (x."type" = 'SAVINGS') DESC, x."openedAt" ASC
  LIMIT 1
) a ON true
WHERE c."activated" = true AND c."mobile" ~ '^[0-9]{10}$'
ON CONFLICT ("handle") DO NOTHING;

-- Simulated merchant directory (ADR-0044 §6): paying one credits EXTERNAL.
INSERT INTO "upi_merchants" ("handle", "name", "category") VALUES
  ('bigbasket@nxbk', 'BigBasket', 'Groceries'),
  ('chaico@nxbk', 'Chai Co.', 'Food'),
  ('sharmaprinters@nxbk', 'Sharma Printers and Stationers', 'Shopping'),
  ('cityrail@nxbk', 'City Rail Tickets', 'Travel'),
  ('wellnesspharmacy@nxbk', 'Wellness Pharmacy', 'Health')
ON CONFLICT ("handle") DO NOTHING;

-- Flagged handles (payer warning; BR §3.5). Simulated external payees.
INSERT INTO "upi_flagged_handles" ("handle", "reason") VALUES
  ('cashback.offer@okaxis', 'Reported for fake cashback collect requests'),
  ('kyc.update.helpdesk@ybl', 'Reported for KYC-update scam requests')
ON CONFLICT ("handle") DO NOTHING;
