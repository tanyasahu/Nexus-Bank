-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('SAVINGS', 'CURRENT', 'SALARY', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "JournalType" AS ENUM ('OPENING', 'SAMPLE', 'TRANSFER', 'UPI', 'BILL', 'INTEREST', 'SETTLEMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "BeneficiaryKind" AS ENUM ('INTERNAL', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "OtpPurpose" AS ENUM ('PAYMENT', 'SCHEDULE');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('TRANSFER', 'UPI', 'BILL');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('INTERNAL', 'NEFT', 'IMPS', 'RTGS', 'UPI', 'BILLPAY');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('AWAITING_OTP', 'PROCESSING', 'SUCCESS', 'FAILED');

-- CreateEnum
CREATE TYPE "ScheduleFrequency" AS ENUM ('ONCE', 'MONTHLY', 'QUARTERLY');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('AWAITING_OTP', 'ACTIVE', 'PAUSED', 'CANCELLED', 'COMPLETED');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "comfortMode" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "comfortPrompted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "customerNumber" TEXT,
ADD COLUMN     "rmId" TEXT,
ADD COLUMN     "upiId" TEXT;

-- CreateTable
CREATE TABLE "relationship_managers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "initials" TEXT NOT NULL,

    CONSTRAINT "relationship_managers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "customerId" TEXT,
    "accountNumber" TEXT NOT NULL,
    "ifsc" TEXT NOT NULL DEFAULT 'NXBK0000123',
    "branch" TEXT NOT NULL DEFAULT 'Koramangala, Bengaluru',
    "type" "AccountType" NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "systemCode" TEXT,
    "balancePaise" BIGINT NOT NULL DEFAULT 0,
    "overdraftLimitPaise" BIGINT NOT NULL DEFAULT 0,
    "holdPaise" BIGINT NOT NULL DEFAULT 0,
    "interestRateBps" INTEGER NOT NULL DEFAULT 0,
    "accruedMilliPaise" BIGINT NOT NULL DEFAULT 0,
    "lastAccruedOn" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "JournalType" NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT,
    "valueDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_postings" (
    "id" TEXT NOT NULL,
    "journalEntryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "balanceAfterPaise" BIGINT NOT NULL,
    "narration" TEXT NOT NULL,
    "valueDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beneficiaries" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nickname" TEXT,
    "accountNumber" TEXT NOT NULL,
    "ifsc" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "kind" "BeneficiaryKind" NOT NULL,
    "internalAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "beneficiaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "consumerLabel" TEXT NOT NULL,

    CONSTRAINT "billers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "purpose" "OtpPurpose" NOT NULL,
    "targetId" TEXT NOT NULL,
    "otpHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "kind" "PaymentKind" NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "beneficiaryId" TEXT,
    "toAccountId" TEXT,
    "payeeName" TEXT NOT NULL,
    "upiId" TEXT,
    "billerId" TEXT,
    "consumerNumber" TEXT,
    "amountPaise" BIGINT NOT NULL,
    "feePaise" BIGINT NOT NULL DEFAULT 0,
    "remarks" TEXT,
    "category" TEXT,
    "status" "PaymentStatus" NOT NULL,
    "failureCode" TEXT,
    "reference" TEXT NOT NULL,
    "utr" TEXT,
    "journalEntryId" TEXT,
    "scheduledTransferId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_transfers" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "beneficiaryId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "remarks" TEXT,
    "frequency" "ScheduleFrequency" NOT NULL,
    "dayOfMonth" INTEGER NOT NULL,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "runsTotal" INTEGER,
    "runsDone" INTEGER NOT NULL DEFAULT 0,
    "status" "ScheduleStatus" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduled_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "responseJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sandbox_clock_state" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "offsetMs" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "sandbox_clock_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_accountNumber_key" ON "accounts"("accountNumber");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_systemCode_key" ON "accounts"("systemCode");

-- CreateIndex
CREATE INDEX "accounts_customerId_idx" ON "accounts"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reference_key" ON "journal_entries"("reference");

-- CreateIndex
CREATE INDEX "ledger_postings_accountId_valueDate_idx" ON "ledger_postings"("accountId", "valueDate");

-- CreateIndex
CREATE INDEX "beneficiaries_customerId_idx" ON "beneficiaries"("customerId");

-- CreateIndex
CREATE INDEX "otp_challenges_targetId_idx" ON "otp_challenges"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"("reference");

-- CreateIndex
CREATE INDEX "payments_customerId_createdAt_idx" ON "payments"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "payments_customerId_idempotencyKey_key" ON "payments"("customerId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_transfers_customerId_idempotencyKey_key" ON "scheduled_transfers"("customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "notifications_customerId_createdAt_idx" ON "notifications"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_customerId_key_route_key" ON "idempotency_records"("customerId", "key", "route");

-- CreateIndex
CREATE UNIQUE INDEX "customers_customerNumber_key" ON "customers"("customerNumber");

-- CreateIndex
CREATE UNIQUE INDEX "customers_upiId_key" ON "customers"("upiId");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_rmId_fkey" FOREIGN KEY ("rmId") REFERENCES "relationship_managers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_transfers" ADD CONSTRAINT "scheduled_transfers_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

