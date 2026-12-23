CREATE TABLE operations_core.crm_account(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),name_key text NOT NULL,
 reference text,reference_key text,active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,id,site_id), UNIQUE(organization_id,site_id,name_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id),
 CHECK((reference IS NULL)=(reference_key IS NULL))
);
CREATE UNIQUE INDEX crm_account_ref_once ON operations_core.crm_account(organization_id,site_id,reference_key) WHERE reference_key IS NOT NULL;
CREATE TABLE operations_core.crm_contact(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,account_id text NOT NULL,
 name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),contact_key text NOT NULL,email text,phone text,active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,id,account_id,site_id), UNIQUE(organization_id,account_id,contact_key),
 FOREIGN KEY(organization_id,account_id,site_id) REFERENCES operations_core.crm_account(organization_id,id,site_id)
);
CREATE INDEX crm_account_directory_idx ON operations_core.crm_account(organization_id,site_id,active,name_key,id);
CREATE INDEX crm_contact_directory_idx ON operations_core.crm_contact(organization_id,site_id,account_id,active,id);
ALTER TABLE operations_core.crm_account ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_account FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_contact FORCE ROW LEVEL SECURITY;
CREATE POLICY crm_account_tenant ON operations_core.crm_account USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY crm_contact_tenant ON operations_core.crm_contact USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
