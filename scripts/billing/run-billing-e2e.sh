#!/usr/bin/env bash
# Pagamento ponta a ponta (P0-4) SEM chaves reais: os webhooks do Stripe e do
# Mercado Pago chegam assinados com segredos de TESTE gerados aqui, passam pelos
# handlers de produção e gravam num Postgres descartável (cadeia inteira de
# migrations) através do PostgREST — o mesmo caminho do Supabase.
#
# Uso:
#   scripts/billing/run-billing-e2e.sh                 (local: Postgres temporário)
#   RLS_DATABASE_URL=postgres://… scripts/billing/run-billing-e2e.sh   (CI)
# NUNCA aponte para um banco real: o banco `billing_e2e` é APAGADO e recriado.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../db/test-db.sh
source "$ROOT/scripts/db/test-db.sh"

PGRST_VERSION="v12.2.3"
PGRST_SHA256="9f71269e61ac3a940281e93ff415760f5957e430e475ba4c3889f3ede7d5527c"
PGRST_PORT="${PGRST_PORT:-55480}"
PGRST_PID=""

cleanup() {
  if [[ -n "$PGRST_PID" ]]; then kill "$PGRST_PID" >/dev/null 2>&1 || true; fi
  testdb_cleanup
}
trap cleanup EXIT

# PostgREST: binário estático fixado por versão e conferido por SHA-256.
postgrest_bin() {
  if [[ -n "${POSTGREST_BIN:-}" ]]; then echo "$POSTGREST_BIN"; return; fi
  local dir="${XDG_CACHE_HOME:-$HOME/.cache}/eletricai/postgrest-$PGRST_VERSION"
  if [[ ! -x "$dir/postgrest" ]]; then
    mkdir -p "$dir"
    local archive="$dir/postgrest.tar.xz"
    curl -sSfL --retry 3 -o "$archive" \
      "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-linux-static-x64.tar.xz"
    echo "$PGRST_SHA256  $archive" | sha256sum -c --quiet - || {
      echo "PostgREST: SHA-256 não confere" >&2
      rm -f "$archive"
      exit 1
    }
    tar -xJf "$archive" -C "$dir"
    rm -f "$archive"
  fi
  echo "$dir/postgrest"
}

testdb_setup billing_e2e
BIN="$(postgrest_bin)"

# Segredo JWT efêmero (só deste processo), como o JWT secret do projeto Supabase.
JWT_SECRET="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)"
LOG="$(mktemp)"
PGRST_DB_URI="$DB_URL" \
  PGRST_DB_SCHEMAS="public" \
  PGRST_DB_ANON_ROLE="anon" \
  PGRST_JWT_SECRET="$JWT_SECRET" \
  PGRST_SERVER_HOST="127.0.0.1" \
  PGRST_SERVER_PORT="$PGRST_PORT" \
  PGRST_LOG_LEVEL="warn" \
  "$BIN" >"$LOG" 2>&1 &
PGRST_PID=$!

for _ in $(seq 1 50); do
  if curl -sf "http://127.0.0.1:$PGRST_PORT/" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$PGRST_PID" 2>/dev/null; then
    echo "PostgREST não subiu:" >&2
    cat "$LOG" >&2
    exit 1
  fi
  sleep 0.2
done
curl -sf "http://127.0.0.1:$PGRST_PORT/" >/dev/null || { cat "$LOG" >&2; exit 1; }
echo "PostgREST $PGRST_VERSION em 127.0.0.1:$PGRST_PORT"

cd "$ROOT"
BILLING_E2E_POSTGREST_URL="http://127.0.0.1:$PGRST_PORT" \
  BILLING_E2E_JWT_SECRET="$JWT_SECRET" \
  bunx vitest run --config vitest.billing-e2e.config.ts
