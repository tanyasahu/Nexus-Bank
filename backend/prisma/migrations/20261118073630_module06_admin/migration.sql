-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('ACTIVE', 'DEBIT_FROZEN', 'TOTAL_FROZEN', 'CLOSED');

-- AlterTable
ALTER TABLE "admin_users" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "status" "CustomerStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusChangedById" TEXT,
ADD COLUMN     "statusReason" TEXT;

-- CreateIndex
CREATE INDEX "accounts_type_status_idx" ON "accounts"("type", "status");

-- CreateIndex
CREATE INDEX "audit_log_entries_customerId_createdAt_idx" ON "audit_log_entries"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_log_entries_actorId_createdAt_idx" ON "audit_log_entries"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_log_entries_action_createdAt_idx" ON "audit_log_entries"("action", "createdAt");

-- CreateIndex
CREATE INDEX "audit_log_entries_createdAt_idx" ON "audit_log_entries"("createdAt");

-- CreateIndex
CREATE INDEX "cards_status_idx" ON "cards"("status");

-- CreateIndex
CREATE INDEX "customers_status_idx" ON "customers"("status");

-- CreateIndex
CREATE INDEX "customers_createdAt_idx" ON "customers"("createdAt");

-- CreateIndex
CREATE INDEX "journal_entries_type_createdAt_idx" ON "journal_entries"("type", "createdAt");

-- CreateIndex
CREATE INDEX "journal_entries_valueDate_idx" ON "journal_entries"("valueDate");

-- CreateIndex
CREATE INDEX "loans_status_idx" ON "loans"("status");

-- CreateIndex
CREATE INDEX "payments_status_createdAt_idx" ON "payments"("status", "createdAt");

-- CreateIndex
CREATE INDEX "payments_createdAt_idx" ON "payments"("createdAt");

-- ADR-0031 §2: DB-level append-only guard for the audit log (ADR-0005).
CREATE OR REPLACE FUNCTION audit_log_entries_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log_entries is append-only (ADR-0005)'; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_entries_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log_entries
  FOR EACH ROW EXECUTE FUNCTION audit_log_entries_immutable();
