// Disposable synthetic QA schema shared by signed-vector and virtual browser tests only.
// Never call on a production database or migration.
export async function installAtomicQaSchema(db:{exec:(sql:string)=>Promise<unknown>}){
 await db.exec(`CREATE SCHEMA qa_passkey;
 CREATE TABLE qa_passkey.employee(organization_id text,site_id text,id text,subject text NOT NULL,session_id text NOT NULL,active boolean NOT NULL,PRIMARY KEY(organization_id,site_id,id));
 CREATE TABLE qa_passkey.credential(organization_id text,site_id text,employee_id text,credential_id text,public_key_hex text NOT NULL,public_key_ref text NOT NULL,origin text NOT NULL,rp_id text NOT NULL,user_handle text NOT NULL,counter bigint NOT NULL CHECK(counter BETWEEN 0 AND 4294967295),device_type text NOT NULL,backed_up boolean NOT NULL,active boolean NOT NULL,PRIMARY KEY(organization_id,credential_id),UNIQUE(organization_id,site_id,employee_id,credential_id),FOREIGN KEY(organization_id,site_id,employee_id) REFERENCES qa_passkey.employee);
 CREATE UNIQUE INDEX one_active_credential ON qa_passkey.credential(organization_id,employee_id) WHERE active;
 CREATE TABLE qa_passkey.challenge(organization_id text,site_id text,employee_id text,credential_id text,id text,state text NOT NULL CHECK(state IN ('pending','consumed')),record jsonb NOT NULL,expected_attendance_sequence integer CHECK(expected_attendance_sequence>=0),PRIMARY KEY(organization_id,id),UNIQUE(organization_id,site_id,employee_id,id),FOREIGN KEY(organization_id,site_id,employee_id,credential_id) REFERENCES qa_passkey.credential(organization_id,site_id,employee_id,credential_id));
 CREATE TABLE qa_passkey.receipt(organization_id text,site_id text,employee_id text,id text,challenge_id text NOT NULL,request_key text NOT NULL,request_digest text NOT NULL CHECK(request_digest ~ '^[a-f0-9]{64}$'),action text NOT NULL CHECK(action IN ('in','out','break_start','break_end')),sequence integer NOT NULL CHECK(sequence>0),received_at timestamptz NOT NULL,PRIMARY KEY(organization_id,id),UNIQUE(organization_id,employee_id,request_key),UNIQUE(organization_id,employee_id,sequence),UNIQUE(organization_id,challenge_id),FOREIGN KEY(organization_id,site_id,employee_id,challenge_id) REFERENCES qa_passkey.challenge(organization_id,site_id,employee_id,id));
 CREATE TABLE qa_passkey.audit(organization_id text,site_id text,id text,employee_id text,event text NOT NULL CHECK(event IN ('mark','revocation')),receipt_id text,PRIMARY KEY(organization_id,id),FOREIGN KEY(organization_id,receipt_id) REFERENCES qa_passkey.receipt(organization_id,id));
 CREATE ROLE qa_atomic NOLOGIN NOSUPERUSER NOBYPASSRLS;
 GRANT USAGE ON SCHEMA operations_core,qa_passkey TO qa_atomic;
 GRANT SELECT,UPDATE ON qa_passkey.employee,qa_passkey.credential TO qa_atomic;
 GRANT SELECT,INSERT ON qa_passkey.challenge TO qa_atomic;
 GRANT UPDATE(state,record) ON qa_passkey.challenge TO qa_atomic;
 GRANT SELECT,INSERT ON qa_passkey.receipt,qa_passkey.audit TO qa_atomic;`)
 for(const table of ['employee','credential','challenge','receipt','audit'])await db.exec(`ALTER TABLE qa_passkey.${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE qa_passkey.${table} FORCE ROW LEVEL SECURITY;CREATE POLICY tenant ON qa_passkey.${table} USING(organization_id=current_setting('browns.organization_id',true)) WITH CHECK(organization_id=current_setting('browns.organization_id',true));`)
}
