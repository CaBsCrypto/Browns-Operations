-- Operational obligations, not issued tax documents or cash movements.
CREATE TABLE operations_core.finance_document(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,kind text NOT NULL CHECK(kind IN ('receivable','payable')),
 order_id text,document_ref text NOT NULL CHECK(length(trim(document_ref)) BETWEEN 1 AND 120),reference_key text NOT NULL,
 currency text NOT NULL CHECK(currency IN ('CLP','USD')),total_minor bigint NOT NULL CHECK(total_minor BETWEEN 1 AND 999999999999999999),
 issued_on date NOT NULL,due_on date NOT NULL CHECK(due_on>=issued_on),
 category text,counterparty_label text,status text NOT NULL CHECK(status IN ('approved','pending','rejected')),
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,kind,reference_key),
 UNIQUE(organization_id,order_id),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id),
 FOREIGN KEY(organization_id,order_id,site_id) REFERENCES operations_core.work_order(organization_id,id,site_id),
 CHECK((kind='receivable' AND order_id IS NOT NULL AND category IS NULL AND counterparty_label IS NULL AND status='approved')
 OR (kind='payable' AND order_id IS NULL AND category IS NOT NULL AND counterparty_label IS NOT NULL))
);
CREATE INDEX finance_document_site_due ON operations_core.finance_document(organization_id,site_id,kind,due_on,id);
ALTER TABLE operations_core.finance_document ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.finance_document FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_doc_read ON operations_core.finance_document FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY finance_doc_append ON operations_core.finance_document FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
