CREATE TABLE operations_core.connector_definition(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('clock','erp','agent')),adapter text NOT NULL CHECK(adapter IN ('unselected','synthetic')),
 label text NOT NULL,label_key text NOT NULL,created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,site_id,kind,label_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.connector_probe(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,connector_id text NOT NULL,request_key text NOT NULL,
 result text NOT NULL CHECK(result IN ('healthy','temporary','fatal','timeout','unconfigured')),
 attempts integer NOT NULL CHECK(attempts BETWEEN 0 AND 3),checked_by text NOT NULL,checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,connector_id,request_key),
 FOREIGN KEY(organization_id,connector_id,site_id) REFERENCES operations_core.connector_definition(organization_id,id,site_id)
);
ALTER TABLE operations_core.connector_definition ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.connector_definition FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.connector_probe ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.connector_probe FORCE ROW LEVEL SECURITY;
CREATE POLICY connector_read ON operations_core.connector_definition FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY connector_append ON operations_core.connector_definition FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY connector_probe_read ON operations_core.connector_probe FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY connector_probe_append ON operations_core.connector_probe FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
