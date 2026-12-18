BEGIN;
ALTER TABLE tickets DROP CONSTRAINT IF EXISTS tickets_status_check;
ALTER TABLE tickets ADD CONSTRAINT tickets_status_check CHECK(status IN
 ('Open','In progress','In review','Resolved','Analysis','Development','Code review','QA','Deploying to staging','Performance','Staging review','Awaiting approval','Changes requested','Approved','Blocked'));
COMMIT;
