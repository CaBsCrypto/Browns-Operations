-- Historical QA records without synchronization time remain explicitly NULL.
ALTER TABLE operations_core.attendance_event ADD COLUMN synchronized_at timestamptz;
CREATE INDEX attendance_history_received_idx ON operations_core.attendance_event(organization_id,employee_id,received_at,sequence);
