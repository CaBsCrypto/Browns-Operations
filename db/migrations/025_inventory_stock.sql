-- All reducers of physical stock or availability must lock this row first.
CREATE TABLE operations_core.inventory_position_guard(
 organization_id text NOT NULL,site_id text NOT NULL,item_id text NOT NULL,location_id text NOT NULL,unit text NOT NULL,
 PRIMARY KEY(organization_id,item_id,location_id),
 FOREIGN KEY(organization_id,item_id,site_id,unit) REFERENCES operations_core.inventory_item(organization_id,id,site_id,unit),
 FOREIGN KEY(organization_id,location_id,site_id) REFERENCES operations_core.inventory_location(organization_id,id,site_id)
);
CREATE TABLE operations_core.inventory_adjustment(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,item_id text NOT NULL,location_id text NOT NULL,unit text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('in','out')),quantity_minor bigint NOT NULL CHECK(quantity_minor BETWEEN 1 AND 999999999999999999),
 adjustment_ref text NOT NULL,reference_key text NOT NULL,reason text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 recorded_by text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,item_id,site_id,unit) REFERENCES operations_core.inventory_item(organization_id,id,site_id,unit),
 FOREIGN KEY(organization_id,location_id,site_id) REFERENCES operations_core.inventory_location(organization_id,id,site_id)
);
CREATE INDEX receipt_position_idx ON operations_core.inventory_receipt(organization_id,site_id,item_id,location_id);
CREATE INDEX adjustment_position_idx ON operations_core.inventory_adjustment(organization_id,site_id,item_id,location_id);
ALTER TABLE operations_core.inventory_position_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_position_guard FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_adjustment ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_adjustment FORCE ROW LEVEL SECURITY;
CREATE POLICY position_guard_tenant ON operations_core.inventory_position_guard USING(organization_id=nullif(current_setting('browns.organization_id',true),'')) WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY adjustment_read ON operations_core.inventory_adjustment FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY adjustment_append ON operations_core.inventory_adjustment FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
-- Security invoker preserves source table RLS. Receipt itself is the inflow, not a second copied event.
CREATE VIEW operations_core.inventory_kardex WITH (security_invoker=true) AS
 SELECT organization_id,site_id,item_id,location_id,unit,id AS source_id,'receipt'::text AS source_kind,'in'::text AS direction,quantity_minor,receipt_ref AS reference,'Confirmed purchase receipt'::text AS reason,received_by AS actor,received_at AS recorded_at
 FROM operations_core.inventory_receipt
 UNION ALL
 SELECT organization_id,site_id,item_id,location_id,unit,id,'adjustment',direction,quantity_minor,adjustment_ref,reason,recorded_by,recorded_at
 FROM operations_core.inventory_adjustment;
