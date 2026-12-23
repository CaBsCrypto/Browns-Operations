-- PostgreSQL schema for the isolated Core model. No production migration has run.
-- Runtime database principal must not own tables and must not be SUPERUSER or BYPASSRLS.
-- A verified server session resolves membership and selects tenant inside a
-- transaction via parameterized set_config('browns.organization_id', tenant, true).
-- This setting is defense in depth; never trust a request-supplied tenant directly.
CREATE SCHEMA operations_core;
CREATE TABLE operations_core.organization (
  id text PRIMARY KEY, name text NOT NULL CHECK (length(trim(name)) > 0),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operations_core.site (
  organization_id text NOT NULL REFERENCES operations_core.organization(id),
  id text NOT NULL, name text NOT NULL CHECK (length(trim(name)) > 0),
  timezone text NOT NULL DEFAULT 'America/Santiago', active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (organization_id,id)
);
CREATE TABLE operations_core.membership (
  organization_id text NOT NULL REFERENCES operations_core.organization(id),
  id text NOT NULL, subject text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','admin','hr','security','sales','operations','warehouse','finance','manager','employee','support')),
  active boolean NOT NULL DEFAULT true, organization_wide boolean NOT NULL DEFAULT false,
  expires_at timestamptz, PRIMARY KEY (organization_id,id), UNIQUE(organization_id,subject),
  CHECK (role <> 'support' OR expires_at IS NOT NULL)
);
CREATE TABLE operations_core.membership_site (
  organization_id text NOT NULL, membership_id text NOT NULL, site_id text NOT NULL,
  PRIMARY KEY(organization_id,membership_id,site_id),
  FOREIGN KEY(organization_id,membership_id) REFERENCES operations_core.membership(organization_id,id),
  FOREIGN KEY(organization_id,site_id) REFERENCES operations_core.site(organization_id,id)
);
CREATE TABLE operations_core.audit_event (
  organization_id text NOT NULL REFERENCES operations_core.organization(id),
  id text NOT NULL, actor_subject text NOT NULL, action text NOT NULL,
  resource_type text NOT NULL, resource_id text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('allowed','denied')),
  occurred_at timestamptz NOT NULL, correlation_id text NOT NULL,
  PRIMARY KEY(organization_id,id)
);
CREATE INDEX audit_org_time_idx ON operations_core.audit_event(organization_id,occurred_at);
ALTER TABLE operations_core.organization ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.organization FORCE ROW LEVEL SECURITY;
CREATE POLICY organization_tenant ON operations_core.organization USING
 (id = nullif(current_setting('browns.organization_id',true),'')) WITH CHECK
 (id = nullif(current_setting('browns.organization_id',true),''));
ALTER TABLE operations_core.site ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.site FORCE ROW LEVEL SECURITY;
CREATE POLICY site_tenant ON operations_core.site USING
 (organization_id = nullif(current_setting('browns.organization_id',true),'')) WITH CHECK
 (organization_id = nullif(current_setting('browns.organization_id',true),''));
ALTER TABLE operations_core.membership ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.membership FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_tenant ON operations_core.membership USING
 (organization_id = nullif(current_setting('browns.organization_id',true),'')) WITH CHECK
 (organization_id = nullif(current_setting('browns.organization_id',true),''));
ALTER TABLE operations_core.membership_site ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.membership_site FORCE ROW LEVEL SECURITY;
CREATE POLICY membership_site_tenant ON operations_core.membership_site USING
 (organization_id = nullif(current_setting('browns.organization_id',true),'')) WITH CHECK
 (organization_id = nullif(current_setting('browns.organization_id',true),''));
ALTER TABLE operations_core.audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.audit_event FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_read ON operations_core.audit_event FOR SELECT USING
 (organization_id = nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY audit_append ON operations_core.audit_event FOR INSERT WITH CHECK
 (organization_id = nullif(current_setting('browns.organization_id',true),''));
-- No UPDATE or DELETE policy for audit. Grant runtime only SELECT/INSERT;
-- restrict each server endpoint by authorization contract, not just RLS.
