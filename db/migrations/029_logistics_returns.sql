CREATE TABLE operations_core.logistics_return(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,shipment_id text NOT NULL,delivery_event_id text NOT NULL,
 quantity_minor bigint NOT NULL CHECK(quantity_minor BETWEEN 1 AND 999999999999999999),
 return_ref text NOT NULL,reference_key text NOT NULL,reason text NOT NULL,evidence_label text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 received_by text NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,delivery_event_id,shipment_id,site_id) REFERENCES operations_core.logistics_delivery_event(organization_id,id,shipment_id,site_id)
);
CREATE INDEX return_delivery_idx ON operations_core.logistics_return(organization_id,delivery_event_id);
ALTER TABLE operations_core.logistics_return ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.logistics_return FORCE ROW LEVEL SECURITY;
CREATE POLICY return_read ON operations_core.logistics_return FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY return_append ON operations_core.logistics_return FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE OR REPLACE VIEW operations_core.inventory_kardex WITH (security_invoker=true) AS
 SELECT organization_id,site_id,item_id,location_id,unit,id AS source_id,'receipt'::text AS source_kind,'in'::text AS direction,quantity_minor,receipt_ref AS reference,'Confirmed purchase receipt'::text AS reason,received_by AS actor,received_at AS recorded_at FROM operations_core.inventory_receipt
 UNION ALL
 SELECT organization_id,site_id,item_id,location_id,unit,id,'adjustment',direction,quantity_minor,adjustment_ref,reason,recorded_by,recorded_at FROM operations_core.inventory_adjustment
 UNION ALL
 SELECT s.organization_id,s.site_id,s.item_id,s.location_id,s.unit,s.id,'dispatch','out',r.quantity_minor,s.shipment_ref,e.reason,e.actor,e.recorded_at
 FROM operations_core.logistics_shipment s JOIN operations_core.logistics_shipment_event e ON e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='dispatch'
 JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id
 UNION ALL
 SELECT s.organization_id,s.site_id,s.item_id,s.location_id,s.unit,t.id,'return','in',t.quantity_minor,t.return_ref,t.reason,t.received_by,t.received_at
 FROM operations_core.logistics_return t JOIN operations_core.logistics_shipment s ON s.organization_id=t.organization_id AND s.id=t.shipment_id;
