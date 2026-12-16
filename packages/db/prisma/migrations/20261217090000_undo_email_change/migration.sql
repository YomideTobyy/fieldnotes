-- Undoing an email change (after Phase 10). Adds one table and some columns;
-- changes nothing that exists. Changes made before this have no undo link.

-- CreateEnum
CREATE TYPE "EmailChangeEvent" AS ENUM ('CHANGED', 'LOCKED', 'UNDONE');

-- AlterTable: after an undo, only a reset link sent by email can set a password.
ALTER TABLE "User" ADD COLUMN     "mustResetByEmail" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EmailChange" ADD COLUMN     "lockTokenHash" TEXT,
ADD COLUMN     "lockedAt" TIMESTAMPTZ(3),
ADD COLUMN     "undoEmailSentAt" TIMESTAMPTZ(3),
ADD COLUMN     "undoExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN     "undoTokenHash" TEXT,
ADD COLUMN     "undoneAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "EmailChangeRecord" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "event" "EmailChangeEvent" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailChangeRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmailChangeRecord_userId_createdAt_idx" ON "EmailChangeRecord"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailChange_undoTokenHash_key" ON "EmailChange"("undoTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "EmailChange_lockTokenHash_key" ON "EmailChange"("lockTokenHash");

-- CreateIndex
CREATE INDEX "EmailChange_oldEmail_idx" ON "EmailChange"("oldEmail");

-- AddForeignKey
ALTER TABLE "EmailChangeRecord" ADD CONSTRAINT "EmailChangeRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A change is locked or undone, never both, and only after it happened.
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_locked_or_undone"
  CHECK ("lockedAt" IS NULL OR "undoneAt" IS NULL);
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_closed_after_use"
  CHECK ("usedAt" IS NOT NULL OR ("lockedAt" IS NULL AND "undoneAt" IS NULL AND "undoExpiresAt" IS NULL));

-- The history is append-only, like the record of password resets.
CREATE FUNCTION "email_change_record_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'EmailChangeRecord % is append-only (%)', OLD."id", TG_OP;
END;
$$;

CREATE TRIGGER "EmailChangeRecord_append_only"
BEFORE UPDATE OR DELETE ON "EmailChangeRecord"
FOR EACH ROW EXECUTE FUNCTION "email_change_record_append_only"();

CREATE TRIGGER "EmailChangeRecord_no_truncate"
BEFORE TRUNCATE ON "EmailChangeRecord"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
