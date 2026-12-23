CREATE TABLE operations_core.csv_import_batch(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('employees','accounts','items')),request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 imported_by text NOT NULL,imported_count integer NOT NULL CHECK(imported_count BETWEEN 1 AND 100),imported_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,site_id,kind,request_digest),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
ALTER TABLE operations_core.csv_import_batch ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.csv_import_batch FORCE ROW LEVEL SECURITY;
CREATE POLICY csv_batch_read ON operations_core.csv_import_batch FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY csv_batch_append ON operations_core.csv_import_batch FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
