#!/usr/bin/env bash
# Banco de teste DESCARTÁVEL com a cadeia inteira de supabase/migrations sobre
# stubs do Supabase. Usado por scripts/rls (P0-5) e scripts/billing (P0-4).
# Uso: `source scripts/db/test-db.sh; testdb_setup <nome_do_banco>`
#   → define DB_URL (e PG_HOST/PG_PORT no modo local).
#   RLS_DATABASE_URL definido: usa esse servidor (CI). Senão sobe um Postgres
#   temporário com /usr/lib/postgresql/<versão>/bin.
# NUNCA aponte para um banco real: o banco <nome> é APAGADO e recriado.

TESTDB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TESTDB_TMP=""
TESTDB_RUN_AS=()

testdb_cleanup() {
  if [[ -n "$TESTDB_TMP" && -d "$TESTDB_TMP" ]]; then
    "${TESTDB_RUN_AS[@]}" "$PG_BIN/pg_ctl" -D "$TESTDB_TMP/data" stop -m fast >/dev/null 2>&1 || true
    rm -rf "$TESTDB_TMP"
  fi
}

testdb_setup() {
  local db_name="$1"
  local admin_url
  if [[ -z "${RLS_DATABASE_URL:-}" ]]; then
    PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
    if [[ -z "$PG_BIN" || ! -x "$PG_BIN/initdb" ]]; then
      echo "Postgres local não encontrado. Defina RLS_DATABASE_URL ou PG_BIN." >&2
      return 2
    fi
    TESTDB_TMP="$(mktemp -d)"
    if [[ "$(id -u)" == "0" ]]; then
      chown -R postgres:postgres "$TESTDB_TMP"
      TESTDB_RUN_AS=(runuser -u postgres --)
    fi
    PG_HOST="$TESTDB_TMP"
    PG_PORT="${TESTDB_PORT:-55439}"
    "${TESTDB_RUN_AS[@]}" "$PG_BIN/initdb" -D "$TESTDB_TMP/data" -A trust -U postgres >/dev/null
    "${TESTDB_RUN_AS[@]}" "$PG_BIN/pg_ctl" -D "$TESTDB_TMP/data" \
      -o "-p $PG_PORT -k $TESTDB_TMP -c listen_addresses=''" \
      -l "$TESTDB_TMP/server.log" start -w >/dev/null
    admin_url="postgresql://postgres@/postgres?host=$TESTDB_TMP&port=$PG_PORT"
    DB_URL="postgresql://postgres@/$db_name?host=$TESTDB_TMP&port=$PG_PORT"
  else
    admin_url="$RLS_DATABASE_URL"
    # Troca só o nome do banco na URL (postgres://u:p@h:porta/<banco>?params).
    DB_URL="$(printf '%s' "$RLS_DATABASE_URL" | sed -E "s#(://[^/]+/)[^?]*#\1$db_name#")"
  fi

  # Stubs e migrations: só erros (o aviso de wal_level do CREATE PUBLICATION é inofensivo).
  local psql=(psql -X -q -v ON_ERROR_STOP=1)
  PGOPTIONS="-c client_min_messages=error" "${psql[@]}" "$admin_url" \
    -c "DROP DATABASE IF EXISTS $db_name" -c "CREATE DATABASE $db_name" >/dev/null
  PGOPTIONS="-c client_min_messages=error" "${psql[@]}" "$DB_URL" \
    -f "$TESTDB_ROOT/supabase/tests/rls/supabase-stubs.sql" >/dev/null

  local applied=0 out f
  for f in $(ls "$TESTDB_ROOT"/supabase/migrations/*.sql | sort); do
    # Cada migration numa transação, como o Supabase aplica.
    if ! out=$(PGOPTIONS="-c client_min_messages=error" "${psql[@]}" "$DB_URL" --single-transaction -f "$f" 2>&1); then
      echo "Migration falhou: $(basename "$f")" >&2
      echo "$out" | grep -m5 -E "ERROR|FATAL" >&2 || echo "$out" | tail -5 >&2
      return 1
    fi
    applied=$((applied + 1))
  done
  echo "migrations aplicadas: $applied"
}
