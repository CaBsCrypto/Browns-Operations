CREATE TABLE operations_core.finance_cash_movement(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('in','out')),currency text NOT NULL CHECK(currency IN ('CLP','USD')),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 999999999999999999),
 statement_ref text NOT NULL,reference_key text NOT NULL,occurred_on date NOT NULL,evidence_label text NOT NULL,
 confirmed_by text NOT NULL,confirmed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,reference_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.finance_cash_reconciliation(
 organization_id text NOT NULL,movement_id text NOT NULL,event_id text NOT NULL,document_id text NOT NULL,site_id text NOT NULL,
 matched_by text NOT NULL,reason text NOT NULL,matched_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,movement_id),UNIQUE(organization_id,event_id),
 FOREIGN KEY(organization_id,movement_id,site_id) REFERENCES operations_core.finance_cash_movement(organization_id,id,site_id),
 FOREIGN KEY(organization_id,event_id,document_id,site_id) REFERENCES operations_core.finance_payment_event(organization_id,id,document_id,site_id)
);
CREATE INDEX cash_site_date_idx ON operations_core.finance_cash_movement(organization_id,site_id,occurred_on,id);
ALTER TABLE operations_core.finance_cash_movement ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_cash_movement FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_cash_reconciliation ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_cash_reconciliation FORCE ROW LEVEL SECURITY;
CREATE POLICY cash_read ON operations_core.finance_cash_movement FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY cash_append ON operations_core.finance_cash_movement FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY reconciliation_read ON operations_core.finance_cash_reconciliation FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY reconciliation_append ON operations_core.finance_cash_reconciliation FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
