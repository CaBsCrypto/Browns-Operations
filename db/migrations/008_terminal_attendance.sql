-- Terminal-bound alternative credential provenance, never a biometric inference.
ALTER TABLE operations_core.attendance_event DROP CONSTRAINT attendance_event_source_check;
ALTER TABLE operations_core.attendance_event ADD COLUMN terminal_id text;
ALTER TABLE operations_core.attendance_event ADD CONSTRAINT attendance_source_terminal CHECK(
 (source='session' AND terminal_id IS NULL) OR
 (source IN ('terminal_qr','terminal_code') AND terminal_id IS NOT NULL)
);
