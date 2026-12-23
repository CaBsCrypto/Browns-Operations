CREATE TABLE operations_core.inventory_reservation(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,order_id text NOT NULL,item_id text NOT NULL,location_id text NOT NULL,unit text NOT NULL,
 quantity_minor bigint NOT NULL CHECK(quantity_minor BETWEEN 1 AND 999999999999999999),
 reservation_ref text NOT NULL,reference_key text NOT NULL,reason text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 reserved_by text NOT NULL,reserved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,id,order_id,site_id,item_id,location_id,unit),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,order_id,site_id) REFERENCES operations_core.work_order(organization_id,id,site_id),
 FOREIGN KEY(organization_id,item_id,site_id,unit) REFERENCES operations_core.inventory_item(organization_id,id,site_id,unit),
 FOREIGN KEY(organization_id,location_id,site_id) REFERENCES operations_core.inventory_location(organization_id,id,site_id)
);
CREATE TABLE operations_core.inventory_reservation_release(
 organization_id text NOT NULL,reservation_id text NOT NULL,site_id text NOT NULL,
 reason text NOT NULL,released_by text NOT NULL,released_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,reservation_id),
 FOREIGN KEY(organization_id,reservation_id,site_id) REFERENCES operations_core.inventory_reservation(organization_id,id,site_id)
);
CREATE INDEX reservation_position_idx ON operations_core.inventory_reservation(organization_id,site_id,item_id,location_id);
ALTER TABLE operations_core.inventory_reservation ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_reservation FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_reservation_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_reservation_release FORCE ROW LEVEL SECURITY;
CREATE POLICY reservation_read ON operations_core.inventory_reservation FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY reservation_append ON operations_core.inventory_reservation FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY reservation_release_read ON operations_core.inventory_reservation_release FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY reservation_release_append ON operations_core.inventory_reservation_release FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE VIEW operations_core.inventory_active_reservation WITH (security_invoker=true) AS
 SELECT r.* FROM operations_core.inventory_reservation r WHERE NOT EXISTS(
 SELECT 1 FROM operations_core.inventory_reservation_release x WHERE x.organization_id=r.organization_id AND x.reservation_id=r.id);
