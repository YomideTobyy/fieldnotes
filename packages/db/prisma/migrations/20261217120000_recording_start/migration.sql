-- Phase 11: one recording per interview. A very long one is several files; each
-- then says where it begins in the interview's recording. Existing recordings
-- keep NULL: nothing about them changes.
ALTER TABLE "Recording" ADD COLUMN "startMs" INTEGER;
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_startMs_check" CHECK ("startMs" >= 0);

-- The rule "a recording never changes, except that its file arrives once" now
-- covers the new column too.
CREATE OR REPLACE FUNCTION "recording_upload_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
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
