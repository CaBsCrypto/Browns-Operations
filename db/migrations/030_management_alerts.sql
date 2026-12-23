CREATE TABLE operations_core.management_alert_scan(
 organization_id text NOT NULL,id text NOT NULL,site_id text NOT NULL,scan_ref text NOT NULL,reference_key text NOT NULL,
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),observed_by text NOT NULL,observed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,id),UNIQUE(organization_id,id,site_id),UNIQUE(organization_id,site_id,reference_key),
 FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.management_alert_observation(
 organization_id text NOT NULL,scan_id text NOT NULL,site_id text NOT NULL,
 rule text NOT NULL CHECK(rule IN ('blocked_orders','pending_payables','unresolved_shortages','fully_reserved_positions')),
 observed_count integer NOT NULL CHECK(observed_count>=0),threshold integer NOT NULL CHECK(threshold BETWEEN 1 AND 1000),
 PRIMARY KEY(organization_id,scan_id,rule),UNIQUE(organization_id,scan_id,site_id,rule),
 FOREIGN KEY(organization_id,scan_id,site_id) REFERENCES operations_core.management_alert_scan(organization_id,id,site_id)
);
CREATE TABLE operations_core.management_alert_ack(
 organization_id text NOT NULL,scan_id text NOT NULL,site_id text NOT NULL,rule text NOT NULL,
 acknowledged_by text NOT NULL,reason text NOT NULL,acknowledged_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,scan_id,rule),
 FOREIGN KEY(organization_id,scan_id,site_id,rule) REFERENCES operations_core.management_alert_observation(organization_id,scan_id,site_id,rule)
);
ALTER TABLE operations_core.management_alert_scan ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.management_alert_scan FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.management_alert_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.management_alert_observation FORCE ROW LEVEL SECURITY;
ALTER TABLE operations_core.management_alert_ack ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.management_alert_ack FORCE ROW LEVEL SECURITY;
CREATE POLICY alert_scan_read ON operations_core.management_alert_scan FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY alert_scan_append ON operations_core.management_alert_scan FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY alert_observation_read ON operations_core.management_alert_observation FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY alert_observation_append ON operations_core.management_alert_observation FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY alert_ack_read ON operations_core.management_alert_ack FOR SELECT USING(organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY alert_ack_append ON operations_core.management_alert_ack FOR INSERT WITH CHECK(organization_id=nullif(current_setting('browns.organization_id',true),''));
