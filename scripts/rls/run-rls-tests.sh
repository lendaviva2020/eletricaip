#!/usr/bin/env bash
# Suíte de RLS (P0-5): aplica TODA a cadeia de supabase/migrations num Postgres
# descartável e verifica o isolamento entre empresas com usuários reais
# (papel `authenticated` + claim `sub`), não com mocks.
#
# Uso:
#   RLS_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres scripts/rls/run-rls-tests.sh
#     (CI: serviço pgvector/pgvector:pg17 — o banco é APAGADO e recriado)
#   scripts/rls/run-rls-tests.sh
#     (local: sobe um Postgres temporário com os binários de /usr/lib/postgresql/<versão>/bin)
#
# NUNCA aponte para um banco real: o script derruba e recria o banco `rls_suite`.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MIG_DIR="$ROOT/supabase/migrations"
TEST_DIR="$ROOT/supabase/tests/rls"
DB_NAME="rls_suite"
TMP=""

cleanup() {
  if [[ -n "$TMP" && -d "$TMP" ]]; then
    "$PG_BIN/pg_ctl" -D "$TMP/data" stop -m fast >/dev/null 2>&1 || true
    rm -rf "$TMP"
  fi
}
trap cleanup EXIT

if [[ -z "${RLS_DATABASE_URL:-}" ]]; then
  PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  if [[ -z "$PG_BIN" || ! -x "$PG_BIN/initdb" ]]; then
    echo "Postgres local não encontrado. Defina RLS_DATABASE_URL ou PG_BIN." >&2
    exit 2
  fi
  TMP="$(mktemp -d)"
  RUN_AS=()
  if [[ "$(id -u)" == "0" ]]; then
    chown -R postgres:postgres "$TMP"
    RUN_AS=(runuser -u postgres --)
  fi
  "${RUN_AS[@]}" "$PG_BIN/initdb" -D "$TMP/data" -A trust -U postgres >/dev/null
  "${RUN_AS[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" -o "-p 55439 -k $TMP -c listen_addresses=''" \
    -l "$TMP/server.log" start -w >/dev/null
  # pg_ctl no cleanup precisa do mesmo usuário
  cleanup() {
    "${RUN_AS[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" stop -m fast >/dev/null 2>&1 || true
    rm -rf "$TMP"
  }
  ADMIN_URL="postgresql://postgres@/postgres?host=$TMP&port=55439"
  DB_URL="postgresql://postgres@/$DB_NAME?host=$TMP&port=55439"
else
  ADMIN_URL="$RLS_DATABASE_URL"
  # Troca só o nome do banco na URL (postgres://u:p@h:porta/<banco>?params).
  DB_URL="$(printf '%s' "$RLS_DATABASE_URL" | sed -E "s#(://[^/]+/)[^?]*#\1$DB_NAME#")"
fi

PSQL=(psql -X -q -v ON_ERROR_STOP=1)
# Stubs e migrations: só erros (o aviso de wal_level do CREATE PUBLICATION é inofensivo).
export PGOPTIONS="-c client_min_messages=error"
"${PSQL[@]}" "$ADMIN_URL" -c "DROP DATABASE IF EXISTS $DB_NAME" -c "CREATE DATABASE $DB_NAME" >/dev/null

"${PSQL[@]}" "$DB_URL" -f "$TEST_DIR/supabase-stubs.sql" >/dev/null

applied=0
for f in $(ls "$MIG_DIR"/*.sql | sort); do
  # Cada migration numa transação, como o Supabase aplica.
  if ! out=$("${PSQL[@]}" "$DB_URL" --single-transaction -f "$f" 2>&1); then
    echo "Migration falhou: $(basename "$f")" >&2
    echo "$out" | grep -m5 -E "ERROR|FATAL" >&2 || echo "$out" | tail -5 >&2
    exit 1
  fi
  applied=$((applied + 1))
done
echo "migrations aplicadas: $applied"

# Testes: NOTICE "ok - …" e WARNING "FALHA - …" (rls_test.ok/fail).
export PGOPTIONS="-c client_min_messages=notice"
status=0
passed=0
failed=0
pending=0
for t in "$TEST_DIR"/[0-9]*.sql; do
  echo "# $(basename "$t")"
  if ! out=$(psql -X -q -v ON_ERROR_STOP=1 "$DB_URL" -f "$t" 2>&1); then
    status=1
  fi
  # Mostra só os resultados (sem o prefixo "psql:arquivo:linha: NOTICE:").
  printf '%s\n' "$out" | sed -nE 's/.*(NOTICE|WARNING|ERROR):  ?((ok|FALHA|PENDENTE) - .*)/\2/p; s/.*ERROR:  ?(.*)/ERRO: \1/p'
  passed=$((passed + $(printf '%s\n' "$out" | grep -c 'NOTICE:  ok - ' || true)))
  failed=$((failed + $(printf '%s\n' "$out" | grep -c 'FALHA - ' || true)))
  pending=$((pending + $(printf '%s\n' "$out" | grep -c 'PENDENTE - ' || true)))
done
echo "verificações: $passed ok, $failed falha(s), $pending defeito(s) conhecido(s) pendente(s)"
if [[ $status -ne 0 || $failed -ne 0 || $passed -eq 0 ]]; then
  echo "SUÍTE DE RLS FALHOU" >&2
  exit 1
fi
echo "suíte de RLS: OK"
