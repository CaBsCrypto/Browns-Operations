CREATE TABLE operations_core.inventory_purchase(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 purchase_ref text NOT NULL,reference_key text NOT NULL,supplier_label text NOT NULL,
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.inventory_purchase_guard(
 organization_id text NOT NULL,purchase_id text NOT NULL,site_id text NOT NULL,
 PRIMARY KEY(organization_id,purchase_id),
 FOREIGN KEY(organization_id,purchase_id,site_id) REFERENCES operations_core.inventory_purchase(organization_id,id,site_id)
);
CREATE TABLE operations_core.inventory_purchase_line(
 organization_id text NOT NULL,id text NOT NULL,purchase_id text NOT NULL,site_id text NOT NULL,item_id text NOT NULL,unit text NOT NULL,
 ordered_minor bigint NOT NULL CHECK(ordered_minor BETWEEN 1 AND 999999999999999999),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,purchase_id,site_id,item_id,unit),UNIQUE(organization_id,purchase_id,item_id),
 FOREIGN KEY(organization_id,purchase_id,site_id) REFERENCES operations_core.inventory_purchase(organization_id,id,site_id),
 FOREIGN KEY(organization_id,item_id,site_id,unit) REFERENCES operations_core.inventory_item(organization_id,id,site_id,unit)
);
CREATE TABLE operations_core.inventory_receipt(
 organization_id text NOT NULL,id text NOT NULL,purchase_id text NOT NULL,line_id text NOT NULL,site_id text NOT NULL,item_id text NOT NULL,unit text NOT NULL,
 location_id text NOT NULL,quantity_minor bigint NOT NULL CHECK(quantity_minor BETWEEN 1 AND 999999999999999999),
 receipt_ref text NOT NULL,reference_key text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 received_by text NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id,item_id,unit,location_id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,line_id,purchase_id,site_id,item_id,unit) REFERENCES operations_core.inventory_purchase_line(organization_id,id,purchase_id,site_id,item_id,unit),
 FOREIGN KEY(organization_id,location_id,site_id) REFERENCES operations_core.inventory_location(organization_id,id,site_id)
);
CREATE INDEX receipt_line_idx ON operations_core.inventory_receipt(organization_id,line_id);
ALTER TABLE operations_core.inventory_purchase ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_purchase FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_purchase_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_purchase_line FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_receipt FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_purchase_guard ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_purchase_guard FORCE ROW LEVEL SECURITY;
CREATE POLICY purchase_read ON operations_core.inventory_purchase FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY purchase_append ON operations_core.inventory_purchase FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY purchase_line_read ON operations_core.inventory_purchase_line FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY purchase_line_append ON operations_core.inventory_purchase_line FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY receipt_read ON operations_core.inventory_receipt FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY receipt_append ON operations_core.inventory_receipt FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY purchase_guard_tenant ON operations_core.inventory_purchase_guard USING(organization_id=nullif(current_setting('browns.organization_id',true),'')) WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
