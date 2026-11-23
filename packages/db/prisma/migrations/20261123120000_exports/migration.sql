-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'EXPIRED');

-- CreateTable
CREATE TABLE "Export" (
    "id" UUID NOT NULL,
    "formId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "fileName" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "snapshotAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "rowCount" INTEGER,
    "byteSize" INTEGER,
    "error" TEXT,
    "expiresAt" TIMESTAMPTZ(3),

    CONSTRAINT "Export_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Export_formId_createdAt_idx" ON "Export"("formId", "createdAt");

-- CreateIndex
CREATE INDEX "Export_status_expiresAt_idx" ON "Export"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Export_one_in_progress_per_form" ON "Export"("formId") WHERE (status IN ('QUEUED', 'RUNNING'));

-- AddForeignKey
ALTER TABLE "Export" ADD CONSTRAINT "Export_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Export" ADD CONSTRAINT "Export_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written checks (not expressible in schema.prisma). They back up the
-- worker's code: a bug there cannot store an impossible export.
ALTER TABLE "Export" ADD CONSTRAINT "Export_counts_not_negative"
  CHECK ("attempts" >= 0 AND ("rowCount" IS NULL OR "rowCount" >= 0) AND ("byteSize" IS NULL OR "byteSize" >= 0));

-- A finished file must have everything the download and the expiry rely on.
ALTER TABLE "Export" ADD CONSTRAINT "Export_succeeded_is_complete"
  CHECK ("status" <> 'SUCCEEDED' OR (
    "finishedAt" IS NOT NULL AND "snapshotAt" IS NOT NULL AND "rowCount" IS NOT NULL
    AND "byteSize" IS NOT NULL AND "expiresAt" IS NOT NULL
  ));
