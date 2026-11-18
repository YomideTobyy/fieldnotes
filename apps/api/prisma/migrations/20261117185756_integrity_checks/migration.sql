-- Hand-written integrity rules. Published FormVersions and Submissions can never be
-- changed, so bad data must be refused on the way in.

-- Emails are stored trimmed and lower-case, which makes the unique index
-- case-insensitive in practice. The API must normalize before writing and looking up.
ALTER TABLE "User" ADD CONSTRAINT "User_email_normalized"
  CHECK ("email" = lower(btrim("email")));

ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_version_positive"
  CHECK ("version" >= 1);

-- NOT NULL does not stop a JSON null ('null'::jsonb), a string or a number.
ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_schemaJson_object"
  CHECK (jsonb_typeof("schemaJson") = 'object');

ALTER TABLE "Submission" ADD CONSTRAINT "Submission_answersJson_object"
  CHECK (jsonb_typeof("answersJson") = 'object');

-- TRUNCATE skips row-level triggers, so it would bypass the append-only and
-- immutable-once-published rules. Block it on both tables. This also covers
-- TRUNCATE ... CASCADE from "User" or "Form". To wipe a dev database, use
-- `prisma migrate reset`, which drops and recreates everything.
CREATE FUNCTION "forbid_truncate"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE is not allowed on "%"', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "FormVersion_no_truncate"
BEFORE TRUNCATE ON "FormVersion"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();

CREATE TRIGGER "Submission_no_truncate"
BEFORE TRUNCATE ON "Submission"
FOR EACH STATEMENT EXECUTE FUNCTION "forbid_truncate"();
