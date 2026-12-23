#!/usr/bin/env bash
# Explicitly opt-in disposable, local PostgreSQL 16 physical cold recovery.
set -euo pipefail
[[ "${BROWNS_NATIVE_RECOVERY:-}" == 1 ]] || { echo 'Set BROWNS_NATIVE_RECOVERY=1 explicitly'; exit 2; }
[[ "$(id -u)" != 0 ]] || { echo 'Run as unprivileged user'; exit 2; }
cd "$(dirname "$0")/.."
BIN=$(realpath "${BROWNS_RECOVERY_POSTGRES_BIN:?Set reviewed native PostgreSQL 16 bin directory}")
DRIVER=$(realpath "${BROWNS_NATIVE_QA_DRIVER:?Set separate QA pg driver directory}")
[[ "$("$BIN/postgres" --version)" == 'postgres (PostgreSQL) 16.'* ]] || exit 2
node - <<'JS'
const net=require('node:net');let s=net.createServer();
s.once('error',()=>{console.error('Refusing occupied/unavailable localhost 5432');process.exitCode=2});
s.listen(5432,'127.0.0.1',()=>s.close());
JS
umask 077
ROOT=$(mktemp -d /tmp/browns-recovery.XXXXXXXX)
SOURCE="$ROOT/source"; RESTORE="$ROOT/restored"; ARCHIVE="$ROOT/archive"
running=''
cleanup(){
  if [[ -n "$running" ]]; then
    "$BIN/pg_ctl" -D "$running" -m fast -w stop || { echo 'Could not verify server shutdown; retaining owned tmp root'; return 1; }
  fi
  if [[ "$ROOT" == /tmp/browns-recovery.* && -d "$ROOT" && ! -L "$ROOT" ]]; then rm -rf -- "$ROOT"; fi
}
trap cleanup EXIT
ADMIN=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
RUNTIME=$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")
printf '%s\n' "$ADMIN" >"$ROOT/pw"
"$BIN/initdb" -D "$SOURCE" -U postgres --pwfile="$ROOT/pw" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --locale=C --encoding=UTF8
rm -f "$ROOT/pw"
export BROWNS_NATIVE_QA=1 BROWNS_NATIVE_QA_DRIVER="$DRIVER" BROWNS_RECOVERY_ROOT="$ROOT" BROWNS_RUNTIME_QA_PASSWORD="$RUNTIME"
export BROWNS_NATIVE_QA_URL="postgresql://postgres:$ADMIN@127.0.0.1:5432/browns_native_qa"
start(){ running="$1"; "$BIN/pg_ctl" -D "$running" -l "$ROOT/server.log" -o "-h 127.0.0.1 -p 5432 -c unix_socket_directories=''" -w start; }
stop(){ "$BIN/pg_ctl" -D "$running" -m fast -w stop; running=''; }
start "$SOURCE"
node - <<'JS'
const {createRequire}=require('module'); const {resolve}=require('path'); const {Client}=createRequire(resolve(process.env.BROWNS_NATIVE_QA_DRIVER,'package.json'))('pg');
(async()=>{const u=new URL(process.env.BROWNS_NATIVE_QA_URL); u.pathname='/postgres'; const c=new Client({connectionString:u.toString()});await c.connect();try{const d=(await c.query('SHOW data_directory')).rows[0].data_directory;if(d!==process.env.BROWNS_RECOVERY_ROOT+'/source')throw Error('Not wrapper-owned source');await c.query('CREATE DATABASE browns_native_qa')}finally{await c.end()}})().catch(e=>{console.error(e.message);process.exitCode=1});
JS
./node_modules/.bin/vitest run src/__tests__/logistics/logistics-flow-e2e.test.ts --maxWorkers=1
node - <<'JS'
const {createRequire}=require('module'); const {resolve}=require('path'); const {Client}=createRequire(resolve(process.env.BROWNS_NATIVE_QA_DRIVER,'package.json'))('pg');
(async()=>{const c=new Client({connectionString:process.env.BROWNS_NATIVE_QA_URL});await c.connect();try{const d=(await c.query('SHOW data_directory')).rows[0].data_directory;if(d!==process.env.BROWNS_RECOVERY_ROOT+'/source')throw Error('Not wrapper-owned source');const p=process.env.BROWNS_RUNTIME_QA_PASSWORD;if(!/^[a-f0-9]{48}$/.test(p))throw Error('Invalid temporary credential');await c.query("ALTER ROLE commercial_qa PASSWORD '"+p+"'")}finally{await c.end()}})().catch(e=>{console.error(e.message);process.exitCode=1});
JS
BROWNS_RECOVERY_STAGE=source ./node_modules/.bin/vitest run src/__tests__/logistics/native-cold-recovery.test.ts --maxWorkers=1
stop
[[ ! -e "$SOURCE/postmaster.pid" ]] && [[ -z "$(find "$SOURCE/pg_tblspc" -mindepth 1 -print -quit)" ]]
mkdir -m 700 "$ARCHIVE" "$RESTORE"
cp -a "$SOURCE/." "$ARCHIVE/"
cp -a "$ARCHIVE/." "$RESTORE/"
printf 'Cold cluster archive bytes: '; du -sb "$ARCHIVE" | cut -f1
start "$RESTORE"
BROWNS_RECOVERY_STAGE=restored ./node_modules/.bin/vitest run src/__tests__/logistics/native-cold-recovery.test.ts --maxWorkers=1
stop
echo 'Both wrapper-owned clusters stopped; temporary source, backup and restore removed on exit.'
