-- Phase 11b: research leads can void a survey or interview (hidden, kept,
-- restorable) or erase it for good (withdrawn consent, real junk).
-- Additive: new columns (all empty), new tables, and new versions of the
-- append-only rules that still refuse everything else.
-- CreateEnum
CREATE TYPE "CollectedKind" AS ENUM ('SURVEY', 'INTERVIEW');

-- CreateEnum
CREATE TYPE "RemovalAction" AS ENUM ('VOIDED', 'RESTORED', 'ERASED');

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "voidedById" UUID;

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMPTZ(3),
ADD COLUMN     "voidedById" UUID;

-- AlterTable
ALTER TABLE "Analysis" ADD COLUMN     "outdatedAt" TIMESTAMPTZ(3),
ADD COLUMN     "quotesRemoved" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ErasedItem" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "kind" "CollectedKind" NOT NULL,
    "itemId" UUID NOT NULL,
    "collectorId" UUID NOT NULL,
    "erasedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "erasedById" UUID NOT NULL,

    CONSTRAINT "ErasedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RemovalRecord" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "action" "RemovalAction" NOT NULL,
    "kind" "CollectedKind" NOT NULL,
    "itemId" UUID NOT NULL,
    "participantCode" TEXT,
    "reason" TEXT,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RemovalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileToDelete" (
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "triedAt" TIMESTAMPTZ(3),

    CONSTRAINT "FileToDelete_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "ErasedItem_kind_itemId_key" ON "ErasedItem"("kind", "itemId");

-- CreateIndex
CREATE INDEX "ErasedItem_collectorId_erasedAt_idx" ON "ErasedItem"("collectorId", "erasedAt");

-- CreateIndex
CREATE INDEX "ErasedItem_projectId_erasedAt_idx" ON "ErasedItem"("projectId", "erasedAt");

-- CreateIndex
CREATE INDEX "RemovalRecord_projectId_createdAt_idx" ON "RemovalRecord"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErasedItem" ADD CONSTRAINT "ErasedItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErasedItem" ADD CONSTRAINT "ErasedItem_collectorId_fkey" FOREIGN KEY ("collectorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ErasedItem" ADD CONSTRAINT "ErasedItem_erasedById_fkey" FOREIGN KEY ("erasedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemovalRecord" ADD CONSTRAINT "RemovalRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemovalRecord" ADD CONSTRAINT "RemovalRecord_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- All three void columns are set together, or none; a reason is 1-200 characters.
-- ("IS NOT NULL" is needed: a CHECK on NULL counts as passed.)
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_void_complete" CHECK (
  ("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL)
  OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND "voidReason" IS NOT NULL
      AND char_length("voidReason") BETWEEN 1 AND 200));
ALTER TABLE "Interview" ADD CONSTRAINT "Interview_void_complete" CHECK (
  ("voidedAt" IS NULL AND "voidedById" IS NULL AND "voidReason" IS NULL)
  OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND "voidReason" IS NOT NULL
      AND char_length("voidReason") BETWEEN 1 AND 200));

-- A file name is a recording id and nothing else (never a path).
ALTER TABLE "FileToDelete" ADD CONSTRAINT "FileToDelete_name_is_an_id"
  CHECK ("name" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

-- ---------------------------------------------------------------------------
-- The append-only rules, now with two exceptions.
--
-- 1. An UPDATE may only void (set the three void columns) or restore (clear
--    them), and change nothing else. The row is compared as a whole (as JSON,
--    minus those columns), so a column added later is protected without
--    changing this. A void can't be rewritten or backdated.
-- 2. A DELETE is allowed only for the one item erase_collected_item() is
--    erasing, in its own transaction (a transaction-local setting it sets),
--    and only once its tombstone (ErasedItem) is written. Ordinary code
--    (Prisma's delete, a stray SQL statement) is still refused, and nothing
--    can be deleted without leaving a tombstone.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "submission_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('fieldnotes.erasing', true) = OLD."id"::text
       AND EXISTS (SELECT 1 FROM "ErasedItem" WHERE "kind" = 'SURVEY' AND "itemId" = OLD."id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Submission % is append-only (%)', OLD."id", TG_OP;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voidedAt', 'voidedById', 'voidReason'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voidedAt', 'voidedById', 'voidReason'])
     OR ((OLD."voidedAt" IS NULL) = (NEW."voidedAt" IS NULL)
         AND (OLD."voidedAt", OLD."voidedById", OLD."voidReason")
             IS DISTINCT FROM (NEW."voidedAt", NEW."voidedById", NEW."voidReason")) THEN
    RAISE EXCEPTION 'Submission % is append-only (%): only voiding or restoring it is allowed', OLD."id", TG_OP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "interview_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('fieldnotes.erasing', true) = OLD."id"::text
       AND EXISTS (SELECT 1 FROM "ErasedItem" WHERE "kind" = 'INTERVIEW' AND "itemId" = OLD."id") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Interview % is append-only (%)', OLD."id", TG_OP;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['voidedAt', 'voidedById', 'voidReason'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['voidedAt', 'voidedById', 'voidReason'])
     OR ((OLD."voidedAt" IS NULL) = (NEW."voidedAt" IS NULL)
         AND (OLD."voidedAt", OLD."voidedById", OLD."voidReason")
             IS DISTINCT FROM (NEW."voidedAt", NEW."voidedById", NEW."voidReason")) THEN
    RAISE EXCEPTION 'Interview % is append-only (%): only voiding or restoring it is allowed', OLD."id", TG_OP;
  END IF;
  RETURN NEW;
END;
$$;

-- A recording: its file arriving (uploadedAt set once), or being erased with its interview.
CREATE OR REPLACE FUNCTION "recording_upload_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('fieldnotes.erasing', true) = OLD."interviewId"::text
       AND EXISTS (SELECT 1 FROM "ErasedItem" WHERE "kind" = 'INTERVIEW' AND "itemId" = OLD."interviewId") THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Recording % cannot be deleted', OLD."id";
  END IF;
  IF OLD."uploadedAt" IS NOT NULL
     OR NEW."uploadedAt" IS NULL
     OR (NEW."id", NEW."interviewId", NEW."entryKey", NEW."mimeType", NEW."durationMs", NEW."byteSize", NEW."sha256", NEW."startMs")
        IS DISTINCT FROM
        (OLD."id", OLD."interviewId", OLD."entryKey", OLD."mimeType", OLD."durationMs", OLD."byteSize", OLD."sha256", OLD."startMs") THEN
    RAISE EXCEPTION 'Recording %: only uploadedAt may be set, once', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

-- Erases one survey or one interview (with its recordings and transcript),
-- nothing else. The API calls it inside the transaction that also writes the
-- tombstone, the record and the files to delete. The setting it uses lasts
-- until the end of that transaction at most, and is cleared before it returns.
CREATE FUNCTION "erase_collected_item"(item_kind "CollectedKind", item_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('fieldnotes.erasing', item_id::text, true);
  IF item_kind = 'INTERVIEW' THEN
    DELETE FROM "Transcript" WHERE "interviewId" = item_id;
    DELETE FROM "Recording" WHERE "interviewId" = item_id;
    DELETE FROM "Interview" WHERE "id" = item_id;
  ELSE
    DELETE FROM "Submission" WHERE "id" = item_id;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nothing to erase: % %', item_kind, item_id;
  END IF;
  PERFORM set_config('fieldnotes.erasing', '', true);
END;
$$;

-- The tombstones and the record are never changed or removed.
CREATE FUNCTION "removal_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% % is append-only (%)', TG_TABLE_NAME, OLD."id", TG_OP;
END;
$$;
CREATE TRIGGER "ErasedItem_append_only"
BEFORE UPDATE OR DELETE ON "ErasedItem"
FOR EACH ROW EXECUTE FUNCTION "removal_append_only"();
CREATE TRIGGER "RemovalRecord_append_only"
BEFORE UPDATE OR DELETE ON "RemovalRecord"
FOR EACH ROW EXECUTE FUNCTION "removal_append_only"();
-- TRUNCATE skips row triggers (see the integrity_checks migration).
CREATE TRIGGER "ErasedItem_no_truncate"
BEFORE TRUNCATE ON "ErasedItem"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "RemovalRecord_no_truncate"
BEFORE TRUNCATE ON "RemovalRecord"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
-- (Interview and Recording had no such guard yet; Submission has.)
CREATE TRIGGER "Interview_no_truncate"
BEFORE TRUNCATE ON "Interview"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
CREATE TRIGGER "Recording_no_truncate"
BEFORE TRUNCATE ON "Recording"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

-- An erased survey or interview is never stored again, whatever code tries
-- (the API checks first, and tells the phone to drop its copy).
CREATE FUNCTION "not_erased_before"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ErasedItem"
             WHERE "itemId" = NEW."id"
               AND "kind" = CASE TG_TABLE_NAME WHEN 'Submission' THEN 'SURVEY' ELSE 'INTERVIEW' END::"CollectedKind") THEN
    RAISE EXCEPTION '% % was erased and cannot be stored again', TG_TABLE_NAME, NEW."id";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Submission_not_erased"
BEFORE INSERT ON "Submission"
FOR EACH ROW EXECUTE FUNCTION "not_erased_before"();
CREATE TRIGGER "Interview_not_erased"
BEFORE INSERT ON "Interview"
FOR EACH ROW EXECUTE FUNCTION "not_erased_before"();

-- The audio file of an erased interview may still be waiting to be deleted
-- (FileToDelete): its recording id can't be used again until it is gone, or
-- the new file would be deleted in its place.
CREATE FUNCTION "recording_not_waiting_deletion"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "FileToDelete" WHERE "name" = NEW."id"::text) THEN
    RAISE EXCEPTION 'Recording % belonged to an erased interview and cannot be used again', NEW."id";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Recording_not_waiting_deletion"
BEFORE INSERT ON "Recording"
FOR EACH ROW EXECUTE FUNCTION "recording_not_waiting_deletion"();
