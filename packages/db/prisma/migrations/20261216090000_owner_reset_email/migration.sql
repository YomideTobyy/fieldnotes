-- Phase 9g: the platform owner no longer makes reset links or sets passwords
-- for other accounts. Instead they can ask for the normal reset email to be
-- sent to the account's own address. This adds that kind of record.
-- Adds only: OWNER_LINK and OWNER_SET stay, so older records still read.
ALTER TYPE "PasswordResetMethod" ADD VALUE 'OWNER_EMAIL';
