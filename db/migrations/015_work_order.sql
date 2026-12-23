-- A single confirmed order per opportunity and accepted quote revision.
CREATE TABLE operations_core.work_order(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,opportunity_id text NOT NULL,account_id text NOT NULL,
 quote_id text NOT NULL,quote_revision integer NOT NULL,currency text NOT NULL CHECK(currency IN ('CLP','USD')),
 total_minor bigint NOT NULL CHECK(total_minor BETWEEN 0 AND 999999999999999999),
 status text NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','planned','assigned','in_progress','blocked','ready_review','closed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,opportunity_id),UNIQUE(organization_id,quote_id,quote_revision),
 FOREIGN KEY(organization_id,opportunity_id,site_id) REFERENCES operations_core.crm_opportunity(organization_id,id,site_id),
 FOREIGN KEY(organization_id,account_id,site_id) REFERENCES operations_core.crm_account(organization_id,id,site_id),
 FOREIGN KEY(organization_id,quote_id,site_id) REFERENCES operations_core.crm_quote(organization_id,id,site_id),
 FOREIGN KEY(organization_id,quote_id,quote_revision) REFERENCES operations_core.crm_quote_version(organization_id,quote_id,revision)
);
CREATE TABLE operations_core.quote_acceptance(
 organization_id text NOT NULL,order_id text NOT NULL,accepted_by text NOT NULL,acceptance_ref text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,order_id),FOREIGN KEY(organization_id,order_id) REFERENCES operations_core.work_order(organization_id,id)
);
CREATE TABLE operations_core.work_order_history(
 organization_id text NOT NULL,order_id text NOT NULL,revision integer NOT NULL,status text NOT NULL,
 actor_subject text NOT NULL,reason text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,order_id,revision),FOREIGN KEY(organization_id,order_id) REFERENCES operations_core.work_order(organization_id,id)
);
ALTER TABLE operations_core.work_order ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_order FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.quote_acceptance ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.quote_acceptance FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_order_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_order_history FORCE ROW LEVEL SECURITY;
CREATE POLICY work_order_tenant ON operations_core.work_order USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY acceptance_read ON operations_core.quote_acceptance FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY acceptance_append ON operations_core.quote_acceptance FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY work_history_read ON operations_core.work_order_history FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY work_history_append ON operations_core.work_order_history FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
