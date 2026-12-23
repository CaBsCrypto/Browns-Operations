CREATE TABLE operations_core.logistics_shipment(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,reservation_id text NOT NULL,order_id text NOT NULL,
 item_id text NOT NULL,location_id text NOT NULL,unit text NOT NULL,assignee_membership_id text NOT NULL,
 shipment_ref text NOT NULL,reference_key text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 prepared_by text NOT NULL,prepared_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,reservation_id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,reservation_id,order_id,site_id,item_id,location_id,unit) REFERENCES operations_core.inventory_reservation(organization_id,id,order_id,site_id,item_id,location_id,unit),
 FOREIGN KEY(organization_id,assignee_membership_id) REFERENCES operations_core.membership(organization_id,id)
);
CREATE TABLE operations_core.logistics_shipment_event(
 organization_id text NOT NULL,shipment_id text NOT NULL,site_id text NOT NULL,
 event_kind text NOT NULL CHECK(event_kind IN ('release','dispatch','cancel')),reason text NOT NULL,
 actor text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,shipment_id,event_kind),
 FOREIGN KEY(organization_id,shipment_id,site_id) REFERENCES operations_core.logistics_shipment(organization_id,id,site_id)
);
ALTER TABLE operations_core.logistics_shipment ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.logistics_shipment FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.logistics_shipment_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.logistics_shipment_event FORCE ROW LEVEL SECURITY;
CREATE POLICY shipment_read ON operations_core.logistics_shipment FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY shipment_append ON operations_core.logistics_shipment FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY shipment_event_read ON operations_core.logistics_shipment_event FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY shipment_event_append ON operations_core.logistics_shipment_event FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE OR REPLACE VIEW operations_core.inventory_active_reservation WITH (security_invoker=true) AS
 SELECT r.* FROM operations_core.inventory_reservation r WHERE NOT EXISTS(
 SELECT 1 FROM operations_core.inventory_reservation_release x WHERE x.organization_id=r.organization_id AND x.reservation_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM operations_core.logistics_shipment s JOIN operations_core.logistics_shipment_event e ON e.organization_id=s.organization_id AND e.shipment_id=s.id
 WHERE s.organization_id=r.organization_id AND s.reservation_id=r.id AND e.event_kind='dispatch');
CREATE OR REPLACE VIEW operations_core.inventory_kardex WITH (security_invoker=true) AS
 SELECT organization_id,site_id,item_id,location_id,unit,id AS source_id,'receipt'::text AS source_kind,'in'::text AS direction,quantity_minor,receipt_ref AS reference,'Confirmed purchase receipt'::text AS reason,received_by AS actor,received_at AS recorded_at FROM operations_core.inventory_receipt
 UNION ALL
 SELECT organization_id,site_id,item_id,location_id,unit,id,'adjustment',direction,quantity_minor,adjustment_ref,reason,recorded_by,recorded_at FROM operations_core.inventory_adjustment
 UNION ALL
 SELECT s.organization_id,s.site_id,s.item_id,s.location_id,s.unit,s.id,'dispatch','out',r.quantity_minor,s.shipment_ref,e.reason,e.actor,e.recorded_at
 FROM operations_core.logistics_shipment s JOIN operations_core.logistics_shipment_event e ON e.organization_id=s.organization_id AND e.shipment_id=s.id AND e.event_kind='dispatch'
 JOIN operations_core.inventory_reservation r ON r.organization_id=s.organization_id AND r.id=s.reservation_id;
