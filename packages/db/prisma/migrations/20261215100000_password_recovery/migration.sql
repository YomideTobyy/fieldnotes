-- Phase 9: password recovery. Adds two tables; changes nothing that exists.
-- PasswordResetToken: one-time links (only a SHA-256 hash of each token).
-- PasswordResetAudit: who reset whose password, when, how. Append-only.

-- CreateEnum
CREATE TYPE "PasswordResetMethod" AS ENUM ('LEAD_LINK', 'OWNER_LINK', 'OWNER_SET', 'EMAIL', 'OWNER_SCRIPT');

-- CreateEnum
CREATE TYPE "PasswordResetEvent" AS ENUM ('LINK_CREATED', 'PASSWORD_CHANGED');

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "method" "PasswordResetMethod" NOT NULL,
    "createdById" UUID,
    "projectId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordResetAudit" (
    "id" UUID NOT NULL,
    "event" "PasswordResetEvent" NOT NULL,
    "method" "PasswordResetMethod" NOT NULL,
    "actorId" UUID,
    "targetId" UUID NOT NULL,
    "projectId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");

-- CreateIndex
CREATE INDEX "PasswordResetAudit_targetId_createdAt_idx" ON "PasswordResetAudit"("targetId", "createdAt");

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetAudit" ADD CONSTRAINT "PasswordResetAudit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetAudit" ADD CONSTRAINT "PasswordResetAudit_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The audit is append-only: rows can be added, never changed or removed, so a
-- reset can't be hidden afterwards (accounts with records can't be deleted
-- either: the foreign keys above are ON DELETE RESTRICT).
CREATE FUNCTION "password_reset_audit_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'PasswordResetAudit % is append-only (%)', OLD."id", TG_OP;
END;
$$;

CREATE TRIGGER "PasswordResetAudit_append_only"
BEFORE UPDATE OR DELETE ON "PasswordResetAudit"
FOR EACH ROW EXECUTE FUNCTION "password_reset_audit_append_only"();

CREATE TRIGGER "PasswordResetAudit_no_truncate"
BEFORE TRUNCATE ON "PasswordResetAudit"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
