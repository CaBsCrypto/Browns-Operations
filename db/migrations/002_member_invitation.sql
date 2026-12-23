-- Tenant-bound internal invitation state. No email addresses or raw tokens.
CREATE TABLE operations_core.membership_invitation (
  organization_id text NOT NULL,
  id text NOT NULL,
  membership_id text NOT NULL,
  invited_subject text NOT NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY(organization_id,id),
  UNIQUE(organization_id,membership_id),
  FOREIGN KEY(organization_id,membership_id) REFERENCES operations_core.membership(organization_id,id),
  CHECK(accepted_at IS NULL OR revoked_at IS NULL)
);
ALTER TABLE operations_core.membership_invitation ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.membership_invitation FORCE ROW LEVEL SECURITY;
CREATE POLICY invitation_tenant ON operations_core.membership_invitation USING
 (organization_id = nullif(current_setting('browns.organization_id',true),''))
 WITH CHECK (organization_id = nullif(current_setting('browns.organization_id',true),''));
-- Grant runtime SELECT/INSERT/UPDATE only; no direct client database access.
