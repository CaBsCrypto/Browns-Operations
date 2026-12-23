-- Minimal operational directory. No salary, national ID, health or biometric data.
CREATE TABLE operations_core.employee (
 organization_id text NOT NULL,
 id text NOT NULL,
 site_id text NOT NULL,
 employee_code text NOT NULL CHECK(length(trim(employee_code)) BETWEEN 1 AND 64),
 display_name text NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 120),
 membership_id text,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 deactivated_at timestamptz,
 PRIMARY KEY(organization_id,id),
 UNIQUE(organization_id,employee_code),
 UNIQUE(organization_id,membership_id),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id),
 FOREIGN KEY(organization_id,membership_id) REFERENCES operations_core.membership(organization_id,id),
 CHECK(active=(deactivated_at IS NULL))
);
CREATE INDEX employee_directory_site_idx ON operations_core.employee(organization_id,site_id,active,id);
ALTER TABLE operations_core.employee ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.employee FORCE ROW LEVEL SECURITY;
CREATE POLICY employee_tenant ON operations_core.employee USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK (organization_id=nullif(current_setting('browns.organization_id',true),''));
