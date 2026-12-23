-- Only consent metadata; no images, facial or fingerprint templates, vectors
-- or third-party biometric identifiers. Scope limited to attendance verification.
CREATE TABLE operations_core.verification_consent_event (
 organization_id text NOT NULL,id text NOT NULL,employee_id text NOT NULL,site_id text NOT NULL,
 sequence integer NOT NULL CHECK(sequence>0),
 purpose text NOT NULL CHECK(purpose='attendance_verification'),
 policy_version text NOT NULL,decision text NOT NULL CHECK(decision IN ('granted','revoked')),
 actor_subject text NOT NULL,occurred_at timestamptz NOT NULL,expires_at timestamptz,
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,employee_id,purpose,sequence),
 FOREIGN KEY(organization_id,employee_id,site_id) REFERENCES operations_core.employee(organization_id,id,site_id),
 CHECK((decision='granted' AND expires_at IS NOT NULL AND expires_at>occurred_at) OR (decision='revoked' AND expires_at IS NULL))
);
ALTER TABLE operations_core.verification_consent_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations_core.verification_consent_event FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_read ON operations_core.verification_consent_event FOR SELECT USING
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
CREATE POLICY consent_append ON operations_core.verification_consent_event FOR INSERT WITH CHECK
 (organization_id=nullif(current_setting('browns.organization_id',true),''));
-- Runtime SELECT/INSERT only, withdrawal appends rather than overwrites.
