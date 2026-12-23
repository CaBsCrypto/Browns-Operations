-- Lock row per document: serialize balance checks without modifying source documents.
CREATE TABLE operations_core.finance_settlement_guard(
 organization_id text NOT NULL,document_id text NOT NULL,site_id text NOT NULL,
 PRIMARY KEY(organization_id,document_id),
 FOREIGN KEY(organization_id,document_id,site_id) REFERENCES operations_core.finance_document(organization_id,id,site_id)
);
CREATE TABLE operations_core.finance_payment_event(
 organization_id text NOT NULL,id text NOT NULL,document_id text NOT NULL,site_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('payment','reversal')),reverses_id text,
 currency text NOT NULL CHECK(currency IN ('CLP','USD')),amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 999999999999999999),
 external_ref text NOT NULL,reference_key text NOT NULL,occurred_on date NOT NULL,reason text NOT NULL,
 idempotency_key text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 recorded_by text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,document_id,site_id),
 UNIQUE(organization_id,idempotency_key),UNIQUE(organization_id,reference_key),UNIQUE(organization_id,reverses_id),
 FOREIGN KEY(organization_id,document_id,site_id) REFERENCES operations_core.finance_document(organization_id,id,site_id),
 FOREIGN KEY(organization_id,reverses_id,document_id,site_id) REFERENCES operations_core.finance_payment_event(organization_id,id,document_id,site_id),
 CHECK((kind='payment' AND reverses_id IS NULL) OR (kind='reversal' AND reverses_id IS NOT NULL AND reverses_id<>id))
);
CREATE INDEX finance_payment_document_idx ON operations_core.finance_payment_event(organization_id,document_id,recorded_at,id);
ALTER TABLE operations_core.finance_settlement_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_settlement_guard FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_payment_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_payment_event FORCE ROW LEVEL SECURITY;
CREATE POLICY settlement_guard_tenant ON operations_core.finance_settlement_guard USING(organization_id=nullif(current_setting('browns.organization_id',true),'')) WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY payment_read ON operations_core.finance_payment_event FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY payment_append ON operations_core.finance_payment_event FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
