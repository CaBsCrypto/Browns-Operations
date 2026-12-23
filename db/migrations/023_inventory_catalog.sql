CREATE TABLE operations_core.inventory_item(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 sku text NOT NULL,sku_key text NOT NULL,name text NOT NULL,
 unit text NOT NULL CHECK(unit IN ('piece','kg','l','m')),
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,id,site_id,unit),UNIQUE(organization_id,site_id,sku_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.inventory_warehouse(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,
 code text NOT NULL,code_key text NOT NULL,name text NOT NULL,
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,site_id,code_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.inventory_location(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,warehouse_id text NOT NULL,
 code text NOT NULL,code_key text NOT NULL,name text NOT NULL,
 created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,id,warehouse_id,site_id),UNIQUE(organization_id,warehouse_id,code_key),
 FOREIGN KEY(organization_id,warehouse_id,site_id) REFERENCES operations_core.inventory_warehouse(organization_id,id,site_id)
);
ALTER TABLE operations_core.inventory_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_item FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_warehouse ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_warehouse FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_location ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.inventory_location FORCE ROW LEVEL SECURITY;
CREATE POLICY inventory_item_read ON operations_core.inventory_item FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY inventory_item_append ON operations_core.inventory_item FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY warehouse_read ON operations_core.inventory_warehouse FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY warehouse_append ON operations_core.inventory_warehouse FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY location_read ON operations_core.inventory_location FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY location_append ON operations_core.inventory_location FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
