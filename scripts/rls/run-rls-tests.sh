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
TEST_DIR="$ROOT/supabase/tests/rls"
# shellcheck source=../db/test-db.sh
source "$ROOT/scripts/db/test-db.sh"
trap testdb_cleanup EXIT
testdb_setup rls_suite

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
