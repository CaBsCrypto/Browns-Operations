ALTER TABLE operations_core.finance_document ADD CONSTRAINT payable_initial_status CHECK(kind<>'payable' OR status='pending');
ALTER TABLE operations_core.finance_document ADD CONSTRAINT payable_fields_bound CHECK(kind<>'payable' OR (
 category IN ('supplies','services','logistics','facilities','other') AND length(trim(counterparty_label)) BETWEEN 1 AND 120));
CREATE TABLE operations_core.finance_payable_decision(
 organization_id text NOT NULL,document_id text NOT NULL,site_id text NOT NULL,
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),decided_by text NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),
 decided_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,document_id),
 FOREIGN KEY(organization_id,document_id,site_id) REFERENCES operations_core.finance_document(organization_id,id,site_id)
);
ALTER TABLE operations_core.finance_payable_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_payable_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY payable_decision_read ON operations_core.finance_payable_decision FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY payable_decision_append ON operations_core.finance_payable_decision FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
