#!/usr/bin/env bash
# Owns one new local PG16 cluster; never uses external DSN or touches existing clusters.
set -euo pipefail
[[ "${BROWNS_ATOMIC_NATIVE:-}" == 1 ]] || { echo 'Set BROWNS_ATOMIC_NATIVE=1 explicitly'; exit 2; }
[[ "$(id -u)" != 0 ]] || { echo 'Run as unprivileged user'; exit 2; }
cd "$(dirname "$0")/.."
BIN=$(realpath "${BROWNS_ATOMIC_POSTGRES_BIN:?Set reviewed native PostgreSQL 16 bin directory}")
DRIVER=$(realpath "${BROWNS_NATIVE_QA_DRIVER:?Set existing separate QA pg driver directory}")
[[ "$("$BIN/postgres" --version)" == 'postgres (PostgreSQL) 16.'* ]] || exit 2
# Choose a currently free loopback high port; if a race takes it, pg_ctl fails
# and data_directory verification prevents use of a different server.
PORT=$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
[[ "$PORT" =~ ^[0-9]+$ ]]
umask 077
ROOT=$(mktemp -d /tmp/browns-atomic.XXXXXXXX)
DATA="$ROOT/data"
cleanup(){
 if [[ -e "$DATA/postmaster.pid" ]]; then
  "$BIN/pg_ctl" -D "$DATA" -m fast -w stop || { echo 'Shutdown unverified; retaining owned tmp root'; return 1; }
 fi
 if [[ "$ROOT" == /tmp/browns-atomic.* && -d "$ROOT" && ! -L "$ROOT" && ! -e "$DATA/postmaster.pid" ]]; then rm -rf -- "$ROOT"; fi
}
trap cleanup EXIT
ADMIN=$(node -e 'console.log(require("crypto").randomBytes(24).toString("hex"))')
printf '%s\n' "$ADMIN" >"$ROOT/pw"
"$BIN/initdb" -D "$DATA" -U postgres --pwfile="$ROOT/pw" --auth-host=scram-sha-256 --auth-local=scram-sha-256 --locale=C --encoding=UTF8 >/dev/null
rm -f "$ROOT/pw"
"$BIN/pg_ctl" -D "$DATA" -l "$ROOT/server.log" -o "-h 127.0.0.1 -p $PORT -c unix_socket_directories=''" -w start
export BROWNS_ATOMIC_ROOT="$ROOT" BROWNS_ATOMIC_URL="postgresql://postgres:$ADMIN@127.0.0.1:$PORT/postgres" BROWNS_NATIVE_QA_DRIVER="$DRIVER"
./node_modules/.bin/vitest run src/__tests__/core/terminal-atomic-poc.test.ts --maxWorkers=1 --reporter=verbose --disableConsoleIntercept
"$BIN/pg_ctl" -D "$DATA" -m fast -w stop
[[ ! -e "$DATA/postmaster.pid" ]]
echo 'Owned atomic native cluster stopped; tmp data removed on exit.'
