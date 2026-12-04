#!/usr/bin/env bash
# Encrypted backup of the remote D1 database (PLAN 8.7). Used by .github/workflows.
# Writes $OUT_DIR/gastos-<UTC timestamp>.sql.gz.age; the plain SQL never leaves $RUNNER_TEMP.
# Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and BACKUP_AGE_PUBLIC_KEY, plus `age` installed.
set -euo pipefail

: "${BACKUP_AGE_PUBLIC_KEY:?BACKUP_AGE_PUBLIC_KEY is not set: add the age public key as a GitHub secret (PLAN 8.7.1)}"
OUT_DIR="${OUT_DIR:-backup}"
TMP="${RUNNER_TEMP:-$(mktemp -d)}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
PLAIN="$TMP/gastos-$STAMP.sql"

cleanup() { rm -f "$PLAIN" "$PLAIN.gz"; }
trap cleanup EXIT

npx wrangler d1 export gastos --remote --output "$PLAIN"
test -s "$PLAIN" || { echo "Empty export" >&2; exit 1; }
gzip -9 "$PLAIN"

mkdir -p "$OUT_DIR"
age --encrypt --recipient "$BACKUP_AGE_PUBLIC_KEY" --output "$OUT_DIR/gastos-$STAMP.sql.gz.age" "$PLAIN.gz"
echo "Encrypted backup: $OUT_DIR/gastos-$STAMP.sql.gz.age ($(wc -c < "$OUT_DIR/gastos-$STAMP.sql.gz.age") bytes)"
