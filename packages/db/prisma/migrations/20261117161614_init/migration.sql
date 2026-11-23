-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'ENUMERATOR');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'ENUMERATOR',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Form" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Form_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FormVersion" (
    "id" UUID NOT NULL,
    "formId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "schemaJson" JSONB NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Submission" (
    "id" UUID NOT NULL,
    "formVersionId" UUID NOT NULL,
    "enumeratorId" UUID NOT NULL,
    "answersJson" JSONB NOT NULL,
    "collectedAt" TIMESTAMPTZ(3) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Form_createdById_idx" ON "Form"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "FormVersion_formId_version_key" ON "FormVersion"("formId", "version");

-- CreateIndex
CREATE INDEX "Submission_formVersionId_collectedAt_idx" ON "Submission"("formVersionId", "collectedAt");

-- CreateIndex
CREATE INDEX "Submission_enumeratorId_collectedAt_idx" ON "Submission"("enumeratorId", "collectedAt");

-- AddForeignKey
ALTER TABLE "Form" ADD CONSTRAINT "Form_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Form"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_formVersionId_fkey" FOREIGN KEY ("formVersionId") REFERENCES "FormVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_enumeratorId_fkey" FOREIGN KEY ("enumeratorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written rules (Prisma's schema language cannot express triggers).
-- They live in the database so no code path can bypass them.
-- ---------------------------------------------------------------------------

-- A FormVersion can be edited or deleted while it is a draft (publishedAt IS NULL).
-- Setting publishedAt is allowed (that is publishing); after that, the row is frozen.
CREATE FUNCTION "form_version_immutable_once_published"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."publishedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'FormVersion % is published and cannot be changed (%)', OLD."id", TG_OP;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "FormVersion_immutable_once_published"
BEFORE UPDATE OR DELETE ON "FormVersion"
FOR EACH ROW EXECUTE FUNCTION "form_version_immutable_once_published"();

-- Submissions are append-only: rows can be inserted, never updated or deleted.
CREATE FUNCTION "submission_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Submission % is append-only (%)', OLD."id", TG_OP;
END;
$$;

CREATE TRIGGER "Submission_append_only"
BEFORE UPDATE OR DELETE ON "Submission"
FOR EACH ROW EXECUTE FUNCTION "submission_append_only"();

-- A submission may only reference a published FormVersion, so its answers are
-- always tied to a questionnaire that can never change underneath them.
CREATE FUNCTION "submission_requires_published_version"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "FormVersion"
    WHERE "id" = NEW."formVersionId" AND "publishedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'FormVersion % is not published; submissions are not allowed', NEW."formVersionId";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Submission_requires_published_version"
BEFORE INSERT ON "Submission"
FOR EACH ROW EXECUTE FUNCTION "submission_requires_published_version"();
