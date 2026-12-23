CREATE TABLE operations_core.crm_quote(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,opportunity_id text NOT NULL,
 currency text NOT NULL CHECK(currency IN ('CLP','USD')),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,id,site_id),
 FOREIGN KEY(organization_id,opportunity_id,site_id) REFERENCES operations_core.crm_opportunity(organization_id,id,site_id)
);
CREATE TABLE operations_core.crm_quote_version(
 organization_id text NOT NULL,quote_id text NOT NULL,revision integer NOT NULL CHECK(revision>0),
 valid_until timestamptz NOT NULL,total_minor bigint NOT NULL CHECK(total_minor BETWEEN 0 AND 999999999999999999),
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,quote_id,revision),
 FOREIGN KEY(organization_id,quote_id) REFERENCES operations_core.crm_quote(organization_id,id)
);
CREATE TABLE operations_core.crm_quote_line(
 organization_id text NOT NULL,quote_id text NOT NULL,revision integer NOT NULL,line_no integer NOT NULL CHECK(line_no BETWEEN 1 AND 100),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 240),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100000),unit_minor bigint NOT NULL CHECK(unit_minor BETWEEN 0 AND 999999999999999999),
 total_minor bigint NOT NULL CHECK(total_minor BETWEEN 0 AND 999999999999999999),
 PRIMARY KEY(organization_id,quote_id,revision,line_no),
 FOREIGN KEY(organization_id,quote_id,revision) REFERENCES operations_core.crm_quote_version(organization_id,quote_id,revision),
 CHECK(total_minor=quantity::bigint*unit_minor)
);
ALTER TABLE operations_core.crm_quote ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_quote FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_quote_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_quote_version FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_quote_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_quote_line FORCE ROW LEVEL SECURITY;
CREATE POLICY quote_read ON operations_core.crm_quote FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY quote_append ON operations_core.crm_quote FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY quote_version_read ON operations_core.crm_quote_version FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY quote_version_append ON operations_core.crm_quote_version FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY quote_line_read ON operations_core.crm_quote_line FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY quote_line_append ON operations_core.crm_quote_line FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
-- No UPDATE/DELETE. New version creates new immutable line snapshots.
