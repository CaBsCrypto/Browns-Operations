-- Attendance records separate from planned shift and physical access.
ALTER TABLE operations_core.employee ADD CONSTRAINT employee_site_identity UNIQUE(organization_id,id,site_id);
CREATE TABLE operations_core.attendance_event (
 organization_id text NOT NULL,id text NOT NULL,employee_id text NOT NULL,site_id text NOT NULL,
 sequence integer NOT NULL CHECK(sequence>0),
 action text NOT NULL CHECK(action IN ('in','break_start','break_end','out')),
 source text NOT NULL CHECK(source IN ('session')),
 claimed_device_at timestamptz,
 received_at timestamptz NOT NULL,
 actor_subject text NOT NULL,
 PRIMARY KEY(organization_id,id),
 UNIQUE(organization_id,employee_id,sequence),
 FOREIGN KEY(organization_id,employee_id,site_id) REFERENCES operations_core.employee(organization_id,id,site_id)
);
CREATE INDEX attendance_employee_sequence_idx ON operations_core.attendance_event(organization_id,employee_id,sequence DESC);
ALTER TABLE operations_core.attendance_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.attendance_event FORCE ROW LEVEL SECURITY;
CREATE POLICY attendance_read ON operations_core.attendance_event FOR SELECT USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY attendance_append ON operations_core.attendance_event FOR INSERT WITH CHECK
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
-- No UPDATE/DELETE policies. Runtime SELECT/INSERT only.
