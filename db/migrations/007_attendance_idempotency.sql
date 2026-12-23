-- Legacy QA events may lack a key; all new API-created events require one.
ALTER TABLE operations_core.attendance_event ADD COLUMN request_key text;
ALTER TABLE operations_core.attendance_event ADD COLUMN request_digest text;
ALTER TABLE operations_core.attendance_event ADD CONSTRAINT attendance_request_pair CHECK(
 (request_key IS NULL AND request_digest IS NULL) OR
 (request_key IS NOT NULL AND request_digest IS NOT NULL AND length(request_key) BETWEEN 16 AND 128 AND request_digest ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX attendance_request_once_idx ON operations_core.attendance_event(organization_id,employee_id,request_key) WHERE request_key IS NOT NULL;
