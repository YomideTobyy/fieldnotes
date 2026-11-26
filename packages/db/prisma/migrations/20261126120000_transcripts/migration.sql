-- CreateTable
CREATE TABLE "Transcript" (
    "interviewId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "updatedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Transcript_pkey" PRIMARY KEY ("interviewId")
);

-- CreateIndex
CREATE INDEX "Transcript_updatedById_idx" ON "Transcript"("updatedById");

-- AddForeignKey
ALTER TABLE "Transcript" ADD CONSTRAINT "Transcript_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transcript" ADD CONSTRAINT "Transcript_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Not empty (an empty transcript is no transcript: the row is removed instead),
-- and at most 500,000 characters (many hours of speech).
ALTER TABLE "Transcript" ADD CONSTRAINT "Transcript_text_check"
  CHECK (btrim("text") <> '' AND char_length("text") <= 500000);
