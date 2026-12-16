-- Phase 10: preferences, email change, AI switches. Adds four tables and one
-- empty column; changes nothing that exists.
-- Every switch starts OFF: no project can start an AI analysis until the
-- platform owner AND one of its research leads have turned AI themes on.

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "aiProvider" TEXT;

-- CreateTable
CREATE TABLE "UserPreferences" (
    "userId" UUID NOT NULL,
    "timeZone" TEXT,
    "dateFormat" TEXT NOT NULL DEFAULT 'text',
    "theme" TEXT NOT NULL DEFAULT 'system',
    "textSize" TEXT NOT NULL DEFAULT 'normal',
    "language" TEXT NOT NULL DEFAULT 'en',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserPreferences_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "EmailChange" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "oldEmail" TEXT NOT NULL,
    "newEmail" TEXT NOT NULL,
    "tokenHash" TEXT,
    "sessionId" UUID NOT NULL,
    "noticeSentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EmailChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
    "aiDailyLimit" INTEGER NOT NULL DEFAULT 5,
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectAiRecord" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "userName" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "provider" TEXT NOT NULL,
    "statement" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectAiRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailChange_tokenHash_key" ON "EmailChange"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailChange_userId_idx" ON "EmailChange"("userId");

-- CreateIndex
CREATE INDEX "ProjectAiRecord_projectId_createdAt_idx" ON "ProjectAiRecord"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "UserPreferences" ADD CONSTRAINT "UserPreferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformSettings" ADD CONSTRAINT "PlatformSettings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAiRecord" ADD CONSTRAINT "ProjectAiRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAiRecord" ADD CONSTRAINT "ProjectAiRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- An address is stored trimmed and lower-case, like User.email.
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_newEmail_normalized"
  CHECK ("newEmail" = lower(btrim("newEmail")));

-- Exactly one row of platform settings, with everything off.
ALTER TABLE "PlatformSettings" ADD CONSTRAINT "PlatformSettings_one_row" CHECK ("id" = 1);
ALTER TABLE "PlatformSettings" ADD CONSTRAINT "PlatformSettings_daily_limit" CHECK ("aiDailyLimit" BETWEEN 1 AND 100);
INSERT INTO "PlatformSettings" ("id") VALUES (1);

-- Turning AI on always records the words that were confirmed.
ALTER TABLE "ProjectAiRecord" ADD CONSTRAINT "ProjectAiRecord_statement_when_on"
  CHECK (NOT "enabled" OR "statement" IS NOT NULL);

-- The record is append-only: who allowed what, and when, can't be changed afterwards.
CREATE FUNCTION "project_ai_record_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ProjectAiRecord % is append-only (%)', OLD."id", TG_OP;
END;
$$;

CREATE TRIGGER "ProjectAiRecord_append_only"
BEFORE UPDATE OR DELETE ON "ProjectAiRecord"
FOR EACH ROW EXECUTE FUNCTION "project_ai_record_append_only"();

CREATE TRIGGER "ProjectAiRecord_no_truncate"
BEFORE TRUNCATE ON "ProjectAiRecord"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
