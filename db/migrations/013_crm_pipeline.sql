CREATE TABLE operations_core.crm_opportunity(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,account_id text NOT NULL,contact_id text,
 owner_membership_id text NOT NULL,title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
 stage text NOT NULL CHECK(stage IN ('lead','qualified','proposal','negotiation','won','lost')),
 next_action text,next_action_at timestamptz,revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,id,site_id),
 FOREIGN KEY(organization_id,account_id,site_id) REFERENCES operations_core.crm_account(organization_id,id,site_id),
 FOREIGN KEY(organization_id,contact_id,account_id,site_id) REFERENCES operations_core.crm_contact(organization_id,id,account_id,site_id),
 FOREIGN KEY(organization_id,owner_membership_id) REFERENCES operations_core.membership(organization_id,id),
 CHECK((stage IN ('won','lost') AND next_action IS NULL AND next_action_at IS NULL) OR
 (stage NOT IN ('won','lost') AND next_action IS NOT NULL AND length(trim(next_action))>0 AND next_action_at IS NOT NULL))
);
CREATE INDEX crm_opportunity_board_idx ON operations_core.crm_opportunity(organization_id,site_id,stage,next_action_at,id);
CREATE TABLE operations_core.crm_opportunity_history(
 organization_id text NOT NULL,opportunity_id text NOT NULL,revision integer NOT NULL,
 owner_membership_id text NOT NULL,stage text NOT NULL,title text NOT NULL,next_action text,next_action_at timestamptz,
 actor_subject text NOT NULL,reason text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,opportunity_id,revision),
 FOREIGN KEY(organization_id,opportunity_id) REFERENCES operations_core.crm_opportunity(organization_id,id)
);
ALTER TABLE operations_core.crm_opportunity ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_opportunity FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_opportunity_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.crm_opportunity_history FORCE ROW LEVEL SECURITY;
CREATE POLICY opportunity_tenant ON operations_core.crm_opportunity USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY opportunity_history_read ON operations_core.crm_opportunity_history FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY opportunity_history_append ON operations_core.crm_opportunity_history FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
