-- Versioned planned shifts, never actual attendance. Preserve historical versions.
CREATE TABLE operations_core.shift_revision (
 organization_id text NOT NULL, schedule_id text NOT NULL, revision integer NOT NULL CHECK(revision>0),
 employee_id text NOT NULL, site_id text NOT NULL, timezone text NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 planned_breaks jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(planned_breaks)='array'),
 cancelled boolean NOT NULL DEFAULT false, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,schedule_id,revision),
 FOREIGN KEY(organization_id,employee_id) REFERENCES operations_core.employee(organization_id,id),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id),
 CHECK(ends_at>starts_at)
);
CREATE INDEX shift_employee_revision_idx ON operations_core.shift_revision(organization_id,employee_id,schedule_id,revision DESC);
ALTER TABLE operations_core.shift_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.shift_revision FORCE ROW LEVEL SECURITY;
CREATE POLICY shift_read ON operations_core.shift_revision FOR SELECT USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY shift_append ON operations_core.shift_revision FOR INSERT WITH CHECK
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
-- Runtime SELECT/INSERT only. Corrections are new revisions.
