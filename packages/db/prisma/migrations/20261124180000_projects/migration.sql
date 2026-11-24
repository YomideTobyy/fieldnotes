-- Phase 5: many independent research projects on one server.
--
-- Structure from `prisma migrate diff`, reordered so existing data is moved
-- before anything is dropped or made required:
--   1. add the new tables and columns (Form.projectId nullable at first);
--   2. move everything that exists into one "Default project":
--        every ADMIN becomes its OWNER, every ENUMERATOR a COLLECTOR,
--        every form belongs to it, the old join code becomes its join code,
--        and the first admin becomes the platform owner;
--   3. make Form.projectId required, then drop the global role and the old
--      single join code.
-- Runs in one transaction (Prisma Migrate): either all of it happens or none.
-- A fresh, empty database gets no default project.

-- 1. New structure --------------------------------------------------------------

CREATE TYPE "ProjectRole" AS ENUM ('OWNER', 'COLLECTOR');

CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "joinCode" TEXT,
    "joinCodeCreatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectMember" (
    "projectId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "ProjectRole" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectMember_pkey" PRIMARY KEY ("projectId","userId")
);

CREATE UNIQUE INDEX "Project_joinCode_key" ON "Project"("joinCode");
CREATE INDEX "ProjectMember_userId_idx" ON "ProjectMember"("userId");

ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectMember" ADD CONSTRAINT "ProjectMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "User" ADD COLUMN "isPlatformOwner" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Form" ADD COLUMN "projectId" UUID;

-- Same rules as the old single join code: upper-case letters and digits.
ALTER TABLE "Project" ADD CONSTRAINT "Project_joinCode_format" CHECK ("joinCode" ~ '^[A-Z0-9]{8,32}$');
-- A code and its creation time come and go together.
ALTER TABLE "Project" ADD CONSTRAINT "Project_joinCode_with_time" CHECK (("joinCode" IS NULL) = ("joinCodeCreatedAt" IS NULL));

-- 2. Move the existing data into the default project ----------------------------

DO $$
DECLARE
  default_project UUID;
  first_admin UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User") THEN
    RETURN; -- a fresh database: nothing to move
  END IF;

  default_project := gen_random_uuid();
  INSERT INTO "Project" ("id", "name", "description", "joinCode", "joinCodeCreatedAt")
  SELECT default_project,
         'Default project',
         'Everything created before projects existed.',
         jc."code",
         jc."createdAt"
  FROM (SELECT 1) AS one
  LEFT JOIN "JoinCode" jc ON jc."id" = 1;

  -- Every account keeps its access: admins lead the project, enumerators
  -- collect for it. (Deactivated accounts too: reactivating restores them.)
  INSERT INTO "ProjectMember" ("projectId", "userId", "role", "createdAt")
  SELECT default_project,
         u."id",
         CASE WHEN u."role" = 'ADMIN' THEN 'OWNER'::"ProjectRole" ELSE 'COLLECTOR'::"ProjectRole" END,
         u."createdAt"
  FROM "User" u;

  UPDATE "Form" SET "projectId" = default_project;

  -- The first active admin (normally the one who set the server up) runs the platform.
  SELECT u."id" INTO first_admin FROM "User" u
  WHERE u."role" = 'ADMIN'
  ORDER BY u."isActive" DESC, u."createdAt", u."id"
  LIMIT 1;
  IF first_admin IS NOT NULL THEN
    UPDATE "User" SET "isPlatformOwner" = true WHERE "id" = first_admin;
  END IF;
END $$;

-- 3. Now required; the old global role and single join code go -----------------

ALTER TABLE "Form" ALTER COLUMN "projectId" SET NOT NULL;
ALTER TABLE "Form" ADD CONSTRAINT "Form_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Form_projectId_createdAt_idx" ON "Form"("projectId", "createdAt");

ALTER TABLE "JoinCode" DROP CONSTRAINT "JoinCode_createdById_fkey";
DROP TABLE "JoinCode";

ALTER TABLE "User" DROP COLUMN "role";
DROP TYPE "Role";
