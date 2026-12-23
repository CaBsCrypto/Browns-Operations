-- Proposed correction and decision are separate immutable records.
ALTER TABLE operations_core.attendance_event ADD CONSTRAINT attendance_event_employee_site_identity UNIQUE(organization_id,id,employee_id,site_id);
CREATE TABLE operations_core.attendance_correction_request (
 organization_id text NOT NULL,id text NOT NULL,event_id text NOT NULL,employee_id text NOT NULL,site_id text NOT NULL,
 requested_by text NOT NULL,proposed_at timestamptz NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,event_id,employee_id,site_id) REFERENCES operations_core.attendance_event(organization_id,id,employee_id,site_id)
);
CREATE TABLE operations_core.attendance_correction_decision (
 organization_id text NOT NULL,request_id text NOT NULL,decided_by text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),decided_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,request_id),
 FOREIGN KEY(organization_id,request_id) REFERENCES operations_core.attendance_correction_request(organization_id,id)
);
CREATE INDEX correction_event_idx ON operations_core.attendance_correction_request(organization_id,event_id,created_at);
ALTER TABLE operations_core.attendance_correction_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.attendance_correction_request FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.attendance_correction_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.attendance_correction_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY correction_request_read ON operations_core.attendance_correction_request FOR SELECT USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY correction_request_append ON operations_core.attendance_correction_request FOR INSERT WITH CHECK
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY correction_decision_read ON operations_core.attendance_correction_decision FOR SELECT USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY correction_decision_append ON operations_core.attendance_correction_decision FOR INSERT WITH CHECK
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
-- No UPDATE/DELETE. Runtime SELECT/INSERT only.
