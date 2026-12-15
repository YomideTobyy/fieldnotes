-- Phase 9: every research lead (OWNER) who has no participant prefix in a
-- project gets one, so they can add participants straight away. The same rule
-- as new projects (suggestParticipantPrefix in packages/shared): the initials
-- of the project's words, up to three letters or digits, or "RL"; a number is
-- added when the prefix is taken in that project (LOM2, LOM3...). Letters with
-- accents are skipped here. Only empty prefixes are filled; nothing else
-- changes, and leads can change theirs on the Team page.
DO $$
DECLARE
  m RECORD;
  base TEXT;
  candidate TEXT;
  n INT;
BEGIN
  FOR m IN
    SELECT pm."projectId", pm."userId", p."name"
    FROM "ProjectMember" pm
    JOIN "Project" p ON p."id" = pm."projectId"
    WHERE pm."role" = 'OWNER' AND pm."participantPrefix" IS NULL
    ORDER BY pm."projectId", pm."createdAt", pm."userId"
  LOOP
    SELECT upper(left(string_agg(left(t.word, 1), '' ORDER BY t.pos), 3))
      INTO base
      FROM regexp_split_to_table(m."name", '[^A-Za-z0-9]+') WITH ORDINALITY AS t(word, pos)
      WHERE t.word <> '';
    base := coalesce(nullif(base, ''), 'RL');
    candidate := base;
    n := 1;
    WHILE EXISTS (
      SELECT 1 FROM "ProjectMember"
      WHERE "projectId" = m."projectId" AND "participantPrefix" = candidate
    ) LOOP
      n := n + 1;
      candidate := base || n;
    END LOOP;
    UPDATE "ProjectMember"
      SET "participantPrefix" = candidate
      WHERE "projectId" = m."projectId" AND "userId" = m."userId";
  END LOOP;
END $$;
