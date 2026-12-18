-- Safe on existing labs. Older activity keeps a null mail_request.
BEGIN;
ALTER TABLE activity ADD COLUMN IF NOT EXISTS mail_request integer;
CREATE UNIQUE INDEX IF NOT EXISTS activity_mail_request ON activity(ticket,mail_request);
COMMIT;
