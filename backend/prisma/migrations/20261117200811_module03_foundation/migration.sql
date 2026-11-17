-- CreateEnum
CREATE TYPE "AdminUserStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "CardKind" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "CardProduct" AS ENUM ('PLATINUM_DEBIT', 'BUSINESS_DEBIT', 'SIGNATURE_CREDIT');

-- CreateEnum
CREATE TYPE "CardStatus" AS ENUM ('ACTIVE', 'LOCKED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "BlockReason" AS ENUM ('LOST', 'STOLEN', 'DAMAGED');

-- CreateEnum
CREATE TYPE "CardChannel" AS ENUM ('ATM', 'POS', 'ONLINE', 'CONTACTLESS');

-- CreateEnum
CREATE TYPE "CardTxnStatus" AS ENUM ('APPROVED', 'DECLINED');

-- CreateEnum
CREATE TYPE "ApplicationType" AS ENUM ('LOAN', 'CREDIT_CARD');

-- CreateEnum
CREATE TYPE "ApplicationChannel" AS ENUM ('STANDARD', 'PRE_APPROVED');

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'DECLINED', 'DISBURSED');

-- CreateEnum
CREATE TYPE "Recommendation" AS ENUM ('APPROVE', 'REFER', 'DECLINE');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('SALARIED', 'SELF_EMPLOYED', 'STUDENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ProductCode" AS ENUM ('PL', 'HL', 'VL', 'ED', 'CC_SIGNATURE');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "LoanCloseReason" AS ENUM ('REPAID', 'FORECLOSED');

-- CreateEnum
CREATE TYPE "InstalmentStatus" AS ENUM ('SCHEDULED', 'OVERDUE', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RepaymentKind" AS ENUM ('EMI', 'FORECLOSURE');

-- CreateEnum
CREATE TYPE "AttemptStatus" AS ENUM ('SUCCESS', 'FAILED');

-- CreateEnum
CREATE TYPE "DepositProduct" AS ENUM ('REGULAR_FD', 'TAX_SAVER_FD', 'RECURRING');

-- CreateEnum
CREATE TYPE "InterestPayout" AS ENUM ('CUMULATIVE', 'QUARTERLY');

-- CreateEnum
CREATE TYPE "DepositStatus" AS ENUM ('ACTIVE', 'MATURED', 'CLOSED_PREMATURE');

-- CreateEnum
CREATE TYPE "RdInstalmentStatus" AS ENUM ('SCHEDULED', 'OVERDUE', 'PAID', 'FORFEITED');

-- CreateEnum
CREATE TYPE "ProductActionKind" AS ENUM ('DEPOSIT_OPEN', 'DEPOSIT_PREMATURE', 'LOAN_PREAPPROVED', 'LOAN_FORECLOSE', 'CARD_PIN_CHANGE');

-- CreateEnum
CREATE TYPE "ProductActionStatus" AS ENUM ('AWAITING_OTP', 'DONE', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AccountType" ADD VALUE 'CREDIT_CARD';
ALTER TYPE "AccountType" ADD VALUE 'DEPOSIT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JournalType" ADD VALUE 'FEE';
ALTER TYPE "JournalType" ADD VALUE 'CARD_PURCHASE';
ALTER TYPE "JournalType" ADD VALUE 'CARD_BILL';
ALTER TYPE "JournalType" ADD VALUE 'LOAN_DISBURSAL';
ALTER TYPE "JournalType" ADD VALUE 'LOAN_REPAYMENT';
ALTER TYPE "JournalType" ADD VALUE 'DEPOSIT_FUNDING';
ALTER TYPE "JournalType" ADD VALUE 'DEPOSIT_INTEREST';
ALTER TYPE "JournalType" ADD VALUE 'DEPOSIT_MATURITY';
ALTER TYPE "JournalType" ADD VALUE 'DEPOSIT_PREMATURE';

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE 'PRODUCT_ACTION';

-- AlterEnum
ALTER TYPE "PaymentKind" ADD VALUE 'CARD_BILL';

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "cardId" TEXT;

-- CreateTable
CREATE TABLE "admin_roles" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permissions" TEXT[],

    CONSTRAINT "admin_roles_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "admin_users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "loginKey" TEXT NOT NULL,
    "roleCode" TEXT NOT NULL,
    "status" "AdminUserStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cards" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" "CardKind" NOT NULL,
    "product" "CardProduct" NOT NULL,
    "status" "CardStatus" NOT NULL DEFAULT 'ACTIVE',
    "panLast4" TEXT NOT NULL,
    "holderName" TEXT NOT NULL,
    "expiryMonth" INTEGER NOT NULL,
    "expiryYear" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "activeDebitForAccountId" TEXT,
    "onlineEnabled" BOOLEAN NOT NULL DEFAULT true,
    "internationalEnabled" BOOLEAN NOT NULL DEFAULT false,
    "contactlessEnabled" BOOLEAN NOT NULL DEFAULT true,
    "atmLimitPaise" BIGINT NOT NULL,
    "posLimitPaise" BIGINT NOT NULL,
    "onlineLimitPaise" BIGINT NOT NULL,
    "contactlessLimitPaise" BIGINT NOT NULL,
    "pinSetAt" TIMESTAMP(3),
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "blockedAt" TIMESTAMP(3),
    "blockReason" "BlockReason",
    "replacesCardId" TEXT,
    "applicationId" TEXT,

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_transactions" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "channel" "CardChannel" NOT NULL,
    "merchant" TEXT NOT NULL,
    "international" BOOLEAN NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "status" "CardTxnStatus" NOT NULL,
    "declineCode" TEXT,
    "businessDate" TIMESTAMP(3) NOT NULL,
    "journalEntryId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "card_statements" (
    "id" TEXT NOT NULL,
    "creditAccountId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "statementDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "statementBalancePaise" BIGINT NOT NULL,
    "minimumDuePaise" BIGINT NOT NULL,
    "overdueNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" "ApplicationType" NOT NULL,
    "channel" "ApplicationChannel" NOT NULL DEFAULT 'STANDARD',
    "productCode" "ProductCode" NOT NULL,
    "amountPaise" BIGINT,
    "tenureMonths" INTEGER,
    "rateBps" INTEGER,
    "emiPaise" BIGINT,
    "processingFeePaise" BIGINT,
    "purpose" TEXT,
    "disbursalAccountId" TEXT,
    "employmentType" "EmploymentType",
    "monthlyIncomePaise" BIGINT,
    "sandboxScore" INTEGER NOT NULL,
    "ageYears" INTEGER NOT NULL,
    "existingEmiPaise" BIGINT NOT NULL,
    "foirBps" INTEGER,
    "recommendation" "Recommendation" NOT NULL,
    "recommendationReasons" JSONB NOT NULL,
    "recommendedLimitPaise" BIGINT,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "reviewStartedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "disbursedAt" TIMESTAMP(3),
    "decidedByAdminId" TEXT,
    "decidedByRole" TEXT,
    "decisionNote" TEXT,
    "overridden" BOOLEAN,
    "approvedLimitPaise" BIGINT,
    "loanId" TEXT,
    "cardId" TEXT,
    "idempotencyKey" TEXT NOT NULL,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_counters" (
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "reference_counters_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" TEXT NOT NULL,
    "loanNumber" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "productCode" "ProductCode" NOT NULL,
    "preApproved" BOOLEAN NOT NULL DEFAULT false,
    "principalPaise" BIGINT NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "tenureMonths" INTEGER NOT NULL,
    "emiPaise" BIGINT NOT NULL,
    "processingFeePaise" BIGINT NOT NULL,
    "emiDay" INTEGER NOT NULL,
    "repaymentAccountId" TEXT NOT NULL,
    "disbursedOn" TIMESTAMP(3) NOT NULL,
    "disbursalJournalId" TEXT NOT NULL,
    "outstandingPrincipalPaise" BIGINT NOT NULL,
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "closedOn" TIMESTAMP(3),
    "closeReason" "LoanCloseReason",

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_instalments" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "emiPaise" BIGINT NOT NULL,
    "principalPaise" BIGINT NOT NULL,
    "interestPaise" BIGINT NOT NULL,
    "openingPrincipalPaise" BIGINT NOT NULL,
    "closingPrincipalPaise" BIGINT NOT NULL,
    "status" "InstalmentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "paidOn" TIMESTAMP(3),
    "lastAttemptOn" TIMESTAMP(3),

    CONSTRAINT "loan_instalments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_repayments" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "instalmentId" TEXT,
    "kind" "RepaymentKind" NOT NULL,
    "attemptedOn" TIMESTAMP(3) NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "principalPaise" BIGINT NOT NULL,
    "interestPaise" BIGINT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "status" "AttemptStatus" NOT NULL,
    "failureCode" TEXT,
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loan_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposits" (
    "id" TEXT NOT NULL,
    "depositNumber" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "product" "DepositProduct" NOT NULL,
    "payout" "InterestPayout" NOT NULL,
    "ledgerAccountId" TEXT NOT NULL,
    "linkedAccountId" TEXT NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "principalPaise" BIGINT NOT NULL,
    "instalmentPaise" BIGINT,
    "tenureMonths" INTEGER NOT NULL,
    "tenureExtraDays" INTEGER NOT NULL DEFAULT 0,
    "openedOn" TIMESTAMP(3) NOT NULL,
    "maturityDate" TIMESTAMP(3) NOT NULL,
    "projectedMaturityPaise" BIGINT NOT NULL,
    "paidInPaise" BIGINT NOT NULL DEFAULT 0,
    "accruedMilliPaise" BIGINT NOT NULL DEFAULT 0,
    "lastAccruedOn" TIMESTAMP(3),
    "interestCreditedPaise" BIGINT NOT NULL DEFAULT 0,
    "interestPaidOutPaise" BIGINT NOT NULL DEFAULT 0,
    "status" "DepositStatus" NOT NULL DEFAULT 'ACTIVE',
    "closedOn" TIMESTAMP(3),
    "closingPayoutPaise" BIGINT,

    CONSTRAINT "deposits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rd_instalments" (
    "id" TEXT NOT NULL,
    "depositId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "status" "RdInstalmentStatus" NOT NULL DEFAULT 'SCHEDULED',
    "paidOn" TIMESTAMP(3),
    "lastAttemptOn" TIMESTAMP(3),
    "journalEntryId" TEXT,

    CONSTRAINT "rd_instalments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_actions" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" "ProductActionKind" NOT NULL,
    "targetId" TEXT,
    "payload" JSONB NOT NULL,
    "status" "ProductActionStatus" NOT NULL DEFAULT 'AWAITING_OTP',
    "failureCode" TEXT,
    "resultJson" JSONB,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "product_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_loginKey_key" ON "admin_users"("loginKey");

-- CreateIndex
CREATE UNIQUE INDEX "cards_activeDebitForAccountId_key" ON "cards"("activeDebitForAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "cards_replacesCardId_key" ON "cards"("replacesCardId");

-- CreateIndex
CREATE UNIQUE INDEX "cards_applicationId_key" ON "cards"("applicationId");

-- CreateIndex
CREATE INDEX "cards_customerId_idx" ON "cards"("customerId");

-- CreateIndex
CREATE INDEX "card_transactions_accountId_channel_businessDate_idx" ON "card_transactions"("accountId", "channel", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "card_transactions_cardId_idempotencyKey_key" ON "card_transactions"("cardId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "card_statements_creditAccountId_periodStart_key" ON "card_statements"("creditAccountId", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "applications_reference_key" ON "applications"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "applications_loanId_key" ON "applications"("loanId");

-- CreateIndex
CREATE UNIQUE INDEX "applications_cardId_key" ON "applications"("cardId");

-- CreateIndex
CREATE INDEX "applications_status_type_submittedAt_idx" ON "applications"("status", "type", "submittedAt");

-- CreateIndex
CREATE INDEX "applications_customerId_productCode_status_idx" ON "applications"("customerId", "productCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "applications_customerId_idempotencyKey_key" ON "applications"("customerId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "loans_loanNumber_key" ON "loans"("loanNumber");

-- CreateIndex
CREATE UNIQUE INDEX "loans_applicationId_key" ON "loans"("applicationId");

-- CreateIndex
CREATE INDEX "loans_customerId_idx" ON "loans"("customerId");

-- CreateIndex
CREATE INDEX "loan_instalments_status_dueDate_idx" ON "loan_instalments"("status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "loan_instalments_loanId_seq_key" ON "loan_instalments"("loanId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "loan_repayments_instalmentId_attemptedOn_key" ON "loan_repayments"("instalmentId", "attemptedOn");

-- CreateIndex
CREATE UNIQUE INDEX "deposits_depositNumber_key" ON "deposits"("depositNumber");

-- CreateIndex
CREATE UNIQUE INDEX "deposits_ledgerAccountId_key" ON "deposits"("ledgerAccountId");

-- CreateIndex
CREATE INDEX "deposits_customerId_idx" ON "deposits"("customerId");

-- CreateIndex
CREATE INDEX "deposits_status_maturityDate_idx" ON "deposits"("status", "maturityDate");

-- CreateIndex
CREATE INDEX "rd_instalments_status_dueDate_idx" ON "rd_instalments"("status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "rd_instalments_depositId_seq_key" ON "rd_instalments"("depositId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "product_actions_customerId_idempotencyKey_key" ON "product_actions"("customerId", "idempotencyKey");

-- Module 02 change (cards-loans-deposits technical-design §9.2 item 6): card
-- bills are paid only through the CARD_BILL payment kind, which credits the
-- real card ledger account. The seeded biller would have sent the money to
-- the BILLERS system account instead. Past BILL payments keep their stored
-- payeeName/billerId strings (no foreign key), so history still renders.
DELETE FROM "billers" WHERE "id" = 'nexus-card';
