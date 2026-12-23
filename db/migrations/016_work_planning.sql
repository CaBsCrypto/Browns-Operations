ALTER TABLE operations_core.work_order ADD COLUMN owner_membership_id text;
ALTER TABLE operations_core.work_order ADD COLUMN due_at timestamptz;
ALTER TABLE operations_core.work_order ADD FOREIGN KEY(organization_id,owner_membership_id) REFERENCES operations_core.membership(organization_id,id);
ALTER TABLE operations_core.work_order ADD CONSTRAINT work_planning_fields CHECK(
 (status='confirmed' AND owner_membership_id IS NULL AND due_at IS NULL) OR
 (status<>'confirmed' AND owner_membership_id IS NOT NULL AND due_at IS NOT NULL)
);
CREATE TABLE operations_core.work_task(
 organization_id text NOT NULL,id text NOT NULL,order_id text NOT NULL,site_id text NOT NULL,title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
 due_at timestamptz NOT NULL,assignee_membership_id text,status text NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','done')),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,order_id,site_id),
 FOREIGN KEY(organization_id,order_id,site_id) REFERENCES operations_core.work_order(organization_id,id,site_id),
 FOREIGN KEY(organization_id,assignee_membership_id) REFERENCES operations_core.membership(organization_id,id),
 CHECK(status='todo' OR assignee_membership_id IS NOT NULL)
);
CREATE INDEX work_task_order_idx ON operations_core.work_task(organization_id,order_id,id);
CREATE TABLE operations_core.work_task_history(
 organization_id text NOT NULL,task_id text NOT NULL,order_revision integer NOT NULL,
 assignee_membership_id text,status text NOT NULL,actor_subject text NOT NULL,reason text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,task_id,order_revision),FOREIGN KEY(organization_id,task_id) REFERENCES operations_core.work_task(organization_id,id)
);
ALTER TABLE operations_core.work_task ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_task FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_task_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.work_task_history FORCE ROW LEVEL SECURITY;
CREATE POLICY work_task_tenant ON operations_core.work_task USING(organization_id=nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY task_history_read ON operations_core.work_task_history FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY task_history_append ON operations_core.work_task_history FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
