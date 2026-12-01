-- AlterTable
ALTER TABLE "admin_users" ADD COLUMN     "authIdentityId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "admin_users_authIdentityId_key" ON "admin_users"("authIdentityId");

