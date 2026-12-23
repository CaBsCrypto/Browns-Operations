CREATE TABLE operations_core.logistics_delivery_event(
 organization_id text NOT NULL,id text NOT NULL,shipment_id text NOT NULL,site_id text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('delivered','missing')),quantity_minor bigint NOT NULL CHECK(quantity_minor BETWEEN 1 AND 999999999999999999),
 delivery_ref text NOT NULL,reference_key text NOT NULL,evidence_label text NOT NULL,evidence_digest text NOT NULL CHECK(evidence_digest ~ '^[0-9a-f]{64}$'),
 reason text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 confirmed_by text NOT NULL,confirmed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,shipment_id,site_id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,shipment_id,site_id) REFERENCES operations_core.logistics_shipment(organization_id,id,site_id)
);
CREATE INDEX delivery_shipment_idx ON operations_core.logistics_delivery_event(organization_id,shipment_id);
ALTER TABLE operations_core.logistics_delivery_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.logistics_delivery_event FORCE ROW LEVEL SECURITY;
CREATE POLICY delivery_read ON operations_core.logistics_delivery_event FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY delivery_append ON operations_core.logistics_delivery_event FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
