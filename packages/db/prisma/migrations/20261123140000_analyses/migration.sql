-- CreateEnum
CREATE TYPE "AnalysisStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "Analysis" (
    "id" UUID NOT NULL,
    "formId" UUID NOT NULL,
    "questionId" TEXT NOT NULL,
    "questionLabel" TEXT NOT NULL,
    "requestedById" UUID NOT NULL,
    "status" "AnalysisStatus" NOT NULL DEFAULT 'QUEUED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "snapshotAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "answersAvailable" INTEGER,
    "answersAnalysed" INTEGER,
    "redactions" JSONB,
    "model" TEXT,
    "resultJson" JSONB,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "error" TEXT,

    CONSTRAINT "Analysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Analysis_formId_createdAt_idx" ON "Analysis"("formId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Analysis_one_in_progress_per_question" ON "Analysis"("formId", "questionId") WHERE (status = ANY (ARRAY['QUEUED'::"AnalysisStatus", 'RUNNING'::"AnalysisStatus"]));

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written checks (not expressible in schema.prisma). They back up the
-- worker's code: a bug there cannot store an impossible analysis.
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_json_is_object"
  CHECK (("redactions" IS NULL OR jsonb_typeof("redactions") = 'object')
     AND ("resultJson" IS NULL OR jsonb_typeof("resultJson") = 'object'));

ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_counts_not_negative"
  CHECK ("attempts" >= 0
     AND ("answersAvailable" IS NULL OR "answersAvailable" >= 0)
     AND ("answersAnalysed" IS NULL OR "answersAnalysed" >= 0));

-- A finished analysis must have everything the dashboard shows.
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_succeeded_is_complete"
  CHECK ("status" <> 'SUCCEEDED' OR (
    "finishedAt" IS NOT NULL AND "snapshotAt" IS NOT NULL AND "resultJson" IS NOT NULL
    AND "redactions" IS NOT NULL AND "model" IS NOT NULL
    AND "answersAvailable" IS NOT NULL AND "answersAnalysed" IS NOT NULL
  ));
