#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_RUN_ID:?GITHUB_RUN_ID is required}"
CONFIG="${WRANGLER_CONFIG:-wrangler.preview.jsonc}"
SOURCE_DB="qr-d1-src-${GITHUB_RUN_ID}"
RESTORE_DB="qr-d1-restore-${GITHUB_RUN_ID}"
TMP_DIR="$(mktemp -d)"
SOURCE_CREATED=0
RESTORE_CREATED=0

cleanup() {
  if [ "$RESTORE_CREATED" -eq 1 ]; then
    npx wrangler d1 delete "$RESTORE_DB" --skip-confirmation || true
  fi
  if [ "$SOURCE_CREATED" -eq 1 ]; then
    npx wrangler d1 delete "$SOURCE_DB" --skip-confirmation || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "Creating disposable source and restore D1 databases"
npx wrangler d1 create "$SOURCE_DB" --location eeur --config "$CONFIG"
SOURCE_CREATED=1
npx wrangler d1 create "$RESTORE_DB" --location eeur --config "$CONFIG"
RESTORE_CREATED=1

npx wrangler d1 execute "$SOURCE_DB" --remote --config "$CONFIG" --command "CREATE TABLE backup_probe (id INTEGER PRIMARY KEY, marker TEXT NOT NULL); INSERT INTO backup_probe(marker) VALUES ('snapshot-ok'), ('snapshot-second-row');"
DUMP="$TMP_DIR/restore.sql"
if ! npx wrangler d1 export "$SOURCE_DB" --remote --skip-confirmation --config "$CONFIG" --output "$DUMP" > "$TMP_DIR/export.log" 2>&1; then
  sed -E 's#https://[^[:space:]]+#<signed-export-url-redacted>#g' "$TMP_DIR/export.log" >&2
  exit 1
fi
test -s "$DUMP"
grep -q 'backup_probe' "$DUMP"

echo "Restoring exported SQL into a separate disposable D1 database"
npx wrangler d1 execute "$RESTORE_DB" --remote --config "$CONFIG" --file "$DUMP"
RESULT="$(npx wrangler d1 execute "$RESTORE_DB" --remote --json --config "$CONFIG" --command "SELECT COUNT(*) AS total_rows FROM backup_probe;")"
echo "$RESULT"
echo "$RESULT" | jq -e '[.. | objects | .total_rows? // empty] | any(. == 2)'

SOURCE_SCHEMA="$(npx wrangler d1 execute "$SOURCE_DB" --remote --json --config "$CONFIG" --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")"
RESTORE_SCHEMA="$(npx wrangler d1 execute "$RESTORE_DB" --remote --json --config "$CONFIG" --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")"
jq -S '[.. | objects | .name? // empty]' <<< "$SOURCE_SCHEMA" > "$TMP_DIR/source-schema.json"
jq -S '[.. | objects | .name? // empty]' <<< "$RESTORE_SCHEMA" > "$TMP_DIR/restore-schema.json"
diff -u "$TMP_DIR/source-schema.json" "$TMP_DIR/restore-schema.json"

echo "D1 SQL export/restore E2E passed; both disposable databases will be deleted."
