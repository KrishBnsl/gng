#!/usr/bin/env bash
# Runs every migration, then the *_test.sql files, against a throwaway Postgres in Docker.
# It never touches your Supabase project. Usage: supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."

name="gng-db-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$name" -e POSTGRES_PASSWORD=test -v "$PWD:/supabase:ro" postgres:17-alpine >/dev/null

# Over TCP, because the image's setup phase briefly runs a server on the socket only.
for i in $(seq 1 60); do
  docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break
  if [ "$i" = 60 ]; then docker logs "$name"; exit 1; fi
  sleep 1
done

sql() { docker exec -e PGOPTIONS="-c client_min_messages=warning" "$name" psql -X -q -v ON_ERROR_STOP=1 -U postgres -o /dev/null -f "/supabase/$1"; }

# Empty stand-ins for the extensions; supabase_stubs.sql has the parts of them we use.
docker exec "$name" sh -c 'for e in pg_net pg_cron; do
  echo "default_version = '"'1.0'"'" > "$(pg_config --sharedir)/extension/$e.control"
  touch "$(pg_config --sharedir)/extension/$e--1.0.sql"
done'
sql tests/supabase_stubs.sql
for f in migrations/*.sql; do sql "$f"; done
# These say they're safe to run more than once.
for f in migrations/0013_*.sql migrations/0014_*.sql migrations/0016_*.sql migrations/0017_*.sql migrations/0018_*.sql migrations/0019_*.sql migrations/0020_*.sql migrations/0021_*.sql migrations/0022_*.sql migrations/0023_*.sql migrations/0024_*.sql migrations/0025_*.sql; do sql "$f"; done
sql tests/helpers.sql

failed=0
for f in tests/*_test.sql; do
  if sql "$f"; then echo "ok    $f"; else echo "FAIL  $f"; failed=1; fi
done
exit "$failed"
