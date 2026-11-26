-- Phase 7: AI theme analyses of one interview question (across all its
-- interviews) and of everything in a project, besides one survey question.
-- Existing analyses (all of one survey question) keep working: they get their
-- form's project and a target key. Nothing is deleted.

-- CreateEnum
CREATE TYPE "AnalysisScope" AS ENUM ('SURVEY_QUESTION', 'INTERVIEW_QUESTION', 'PROJECT');

-- The new columns, filled in for existing rows before they become required.
ALTER TABLE "Analysis"
  ADD COLUMN "documentsShortened" INTEGER,
  ADD COLUMN "projectId" UUID,
  ADD COLUMN "scope" "AnalysisScope" NOT NULL DEFAULT 'SURVEY_QUESTION',
  ADD COLUMN "target" TEXT;

UPDATE "Analysis" a
SET "projectId" = f."projectId",
    "target" = a."formId"::text || ':' || a."questionId"
FROM "Form" f
WHERE f."id" = a."formId";

ALTER TABLE "Analysis"
  ALTER COLUMN "projectId" SET NOT NULL,
  ALTER COLUMN "target" SET NOT NULL,
  ALTER COLUMN "formId" DROP NOT NULL,
  ALTER COLUMN "questionId" DROP NOT NULL;

-- One analysis in progress per target (was: per survey question).
DROP INDEX "Analysis_one_in_progress_per_question";
CREATE UNIQUE INDEX "Analysis_one_in_progress_per_target" ON "Analysis"("projectId", "target") WHERE (status = ANY (ARRAY['QUEUED'::"AnalysisStatus", 'RUNNING'::"AnalysisStatus"]));

-- CreateIndex
CREATE INDEX "Analysis_projectId_createdAt_idx" ON "Analysis"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The scope, the form, the question and the target always agree.
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_scope_check" CHECK (
  ("scope" = 'PROJECT' AND "formId" IS NULL AND "questionId" IS NULL AND "target" = 'project')
  OR ("scope" <> 'PROJECT' AND "formId" IS NOT NULL AND "questionId" IS NOT NULL
      AND "target" = "formId"::text || ':' || "questionId")
);

-- An analysis's form is always one of its project's (a second lock, beside the API's).
CREATE FUNCTION analysis_form_in_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."formId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Form" f WHERE f."id" = NEW."formId" AND f."projectId" = NEW."projectId"
  ) THEN
    RAISE EXCEPTION 'An analysis must be about a form of its own project';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER analysis_form_in_project BEFORE INSERT OR UPDATE OF "formId", "projectId" ON "Analysis"
  FOR EACH ROW EXECUTE FUNCTION analysis_form_in_project();
