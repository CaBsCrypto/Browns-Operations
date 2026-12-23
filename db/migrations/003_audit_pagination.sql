-- Stable keyset pagination across tied timestamps; tenant remains the prefix.
CREATE INDEX audit_org_time_id_idx ON operations_core.audit_event(organization_id,occurred_at DESC,id DESC);
