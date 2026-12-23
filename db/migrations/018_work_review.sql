ALTER TABLE operations_core.work_task ADD COLUMN evidence_min_revision integer NOT NULL DEFAULT 0 CHECK(evidence_min_revision>=0);
ALTER TABLE operations_core.work_evidence ADD COLUMN order_revision integer NOT NULL DEFAULT 0 CHECK(order_revision>=0);
CREATE TABLE operations_core.work_review_submission(
 organization_id text NOT NULL,order_id text NOT NULL,site_id text NOT NULL,revision integer NOT NULL,
 submitted_by text NOT NULL,reason text NOT NULL,submitted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,order_id,revision),
 FOREIGN KEY(organization_id,order_id,site_id) REFERENCES operations_core.work_order(organization_id,id,site_id)
);
CREATE TABLE operations_core.work_review_decision(
 organization_id text NOT NULL,order_id text NOT NULL,submission_revision integer NOT NULL,decision_revision integer NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approve','reject')),decided_by text NOT NULL,reason text NOT NULL,decided_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,order_id,submission_revision),
 FOREIGN KEY(organization_id,order_id,submission_revision) REFERENCES operations_core.work_review_submission(organization_id,order_id,revision)
);
ALTER TABLE operations_core.work_review_submission ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_review_submission FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_review_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_review_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY review_sub_read ON operations_core.work_review_submission FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY review_sub_append ON operations_core.work_review_submission FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY review_dec_read ON operations_core.work_review_decision FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY review_dec_append ON operations_core.work_review_decision FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
