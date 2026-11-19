-- Hand-written rules for form versions. The API checks the same things first;
-- these make sure no code path (a bug, a script, a race) can break them.

-- At most one draft (publishedAt IS NULL) per form.
-- Locking the parent Form row makes concurrent inserts for the same form take
-- turns, so two transactions cannot both see "no draft yet" and both insert one.
CREATE FUNCTION "form_version_single_draft"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."publishedAt" IS NULL THEN
    PERFORM 1 FROM "Form" WHERE "id" = NEW."formId" FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM "FormVersion"
      WHERE "formId" = NEW."formId" AND "publishedAt" IS NULL AND "id" <> NEW."id"
    ) THEN
      RAISE EXCEPTION 'Form % already has a draft version', NEW."formId";
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "FormVersion_single_draft"
BEFORE INSERT ON "FormVersion"
FOR EACH ROW EXECUTE FUNCTION "form_version_single_draft"();

-- A published version must contain at least one question. (Full validation of
-- the definition happens in the API with the shared Zod schema; this is the
-- part the database can check on its own.)
ALTER TABLE "FormVersion" ADD CONSTRAINT "FormVersion_published_has_questions"
  CHECK (
    "publishedAt" IS NULL
    OR CASE
      WHEN jsonb_typeof("schemaJson" -> 'questions') = 'array'
        THEN jsonb_array_length("schemaJson" -> 'questions') > 0
      ELSE false
    END
  );
