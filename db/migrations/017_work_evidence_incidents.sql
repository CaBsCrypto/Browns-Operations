ALTER TABLE operations_core.work_order ADD COLUMN blocked_from text;
ALTER TABLE operations_core.work_order ADD CONSTRAINT work_blocked_origin CHECK(
 (status='blocked' AND blocked_from IN ('planned','assigned','in_progress')) OR
 (status<>'blocked' AND blocked_from IS NULL)
);
CREATE TABLE operations_core.work_evidence(
 organization_id text NOT NULL,id text NOT NULL,order_id text NOT NULL,site_id text NOT NULL,task_id text NOT NULL,
 filename text NOT NULL,mime_type text NOT NULL CHECK(mime_type='text/plain'),
 content text NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 16384),
 content_digest text NOT NULL CHECK(content_digest ~ '^[0-9a-f]{64}$'),created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,task_id,order_id,site_id) REFERENCES operations_core.work_task(organization_id,id,order_id,site_id)
);
CREATE TABLE operations_core.work_incident(
 organization_id text NOT NULL,id text NOT NULL,order_id text NOT NULL,site_id text NOT NULL,title text NOT NULL,reason text NOT NULL,
 raised_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
 resolved_by text,resolution text,resolved_at timestamptz,
 PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,order_id,site_id) REFERENCES operations_core.work_order(organization_id,id,site_id),
 CHECK((status='open' AND resolved_by IS NULL AND resolution IS NULL AND resolved_at IS NULL) OR
 (status='resolved' AND resolved_by IS NOT NULL AND resolution IS NOT NULL AND resolved_at IS NOT NULL))
);
CREATE INDEX work_incident_order_status_idx ON operations_core.work_incident(organization_id,order_id,status,id);
ALTER TABLE operations_core.work_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_incident ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_incident FORCE ROW LEVEL SECURITY;
CREATE POLICY work_evidence_read ON operations_core.work_evidence FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY work_evidence_append ON operations_core.work_evidence FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY work_incident_tenant ON operations_core.work_incident USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
