#!/usr/bin/env bash
set -euo pipefail

[[ -n "$CLOUDFLARE_API_TOKEN" && -n "$CLOUDFLARE_ACCOUNT_ID" && -n "$D1_EXPORT_TOKEN" && -n "$GITHUB_RUN_ID" ]] || {
  echo "Cloudflare credentials and GITHUB_RUN_ID are required." >&2
  exit 1
}

API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID"
BUCKET="qr-menu-platform-media-backup-prod"
MANIFEST_KEY="snapshots/d1/2026-12-07T14-45-45-063Z-cf_4a57dd37b49916f799e3596b0cae535e47fd3315dcb79b1a37dbf04f7527e3b2.sql.json"
DB_NAME="qr-menu-d1-restore-e2e-$GITHUB_RUN_ID"
TMP_DIR="$(mktemp -d)"
DB_ID=""

cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "$DB_ID" ]]; then
    echo "Deleting isolated restore-test database."
    local response
    response="$(curl --silent --show-error --request DELETE \
      --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
      "$API/d1/database/$DB_ID")"
    if ! echo "$response" | jq -e '.success == true' >/dev/null; then
      echo "ERROR: disposable D1 cleanup failed." >&2
      echo "$response" | jq '{success, errors, messages}' >&2 || true
      status=1
    else
      echo "Disposable D1 database deleted."
    fi
  fi
  rm -rf "$TMP_DIR"
  exit "$status"
}
trap cleanup EXIT

BASE_URL="https://qr-menu-d1-backup-prod.botzik841.workers.dev"
echo "Reading the Production D1 backup manifest through the authenticated backup endpoint."
curl --silent --show-error --fail --get \
  --header "Authorization: Bearer $D1_EXPORT_TOKEN" \
  --data-urlencode "key=$MANIFEST_KEY" \
  "$BASE_URL/__internal/backup-object" --output "$TMP_DIR/manifest.json"
BACKUP_KEY="$(jq -er '.key' "$TMP_DIR/manifest.json")"
EXPECTED_SIZE="$(jq -er '.size' "$TMP_DIR/manifest.json")"
SOURCE_DATABASE_ID="$(jq -er '.databaseId' "$TMP_DIR/manifest.json")"
[[ "$SOURCE_DATABASE_ID" == "96dacfe1-798f-43c8-8813-2061bd5a20de" ]] || {
  echo "Backup manifest does not match the configured Production D1 database." >&2
  exit 1
}
[[ "$BACKUP_KEY" == snapshots/d1/*.sql ]] || {
  echo "Backup manifest contains an unexpected object key." >&2
  exit 1
}

echo "Downloading the exact SQL object referenced by the manifest."
curl --silent --show-error --fail --get \
  --header "Authorization: Bearer $D1_EXPORT_TOKEN" \
  --data-urlencode "key=$BACKUP_KEY" \
  "$BASE_URL/__internal/backup-object" --output "$TMP_DIR/production-backup.sql"
ACTUAL_SIZE="$(wc -c < "$TMP_DIR/production-backup.sql" | tr -d ' ')"
[[ "$ACTUAL_SIZE" == "$EXPECTED_SIZE" ]] || {
  echo "SQL backup size mismatch: expected $EXPECTED_SIZE bytes, received $ACTUAL_SIZE." >&2
  exit 1
}
echo "Verified backup file size: $ACTUAL_SIZE bytes."

echo "Creating a separate EU D1 database for restore verification."
CREATE_RESPONSE="$(curl --silent --show-error --request POST \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data "$(jq -n --arg name "$DB_NAME" '{name:$name,jurisdiction:"eu",primary_location_hint:"eeur",read_replication:{mode:"disabled"}}')" \
  "$API/d1/database")"
if ! echo "$CREATE_RESPONSE" | jq -e '.success == true and (.result.uuid | type == "string")' >/dev/null; then
  echo "$CREATE_RESPONSE" | jq '{success, errors, messages}' >&2
  exit 1
fi
DB_ID="$(echo "$CREATE_RESPONSE" | jq -r '.result.uuid')"
[[ "$DB_ID" != "$SOURCE_DATABASE_ID" ]] || {
  echo "Safety stop: restore target unexpectedly matches Production database ID." >&2
  exit 1
}
echo "Disposable target created: $DB_NAME."

echo "Importing the actual Production SQL backup into the disposable database."
npx wrangler d1 execute "$DB_NAME" --remote --yes \
  --config wrangler.d1-backup.jsonc --file "$TMP_DIR/production-backup.sql"

echo "Checking restored application tables."
SCHEMA_JSON="$(npx wrangler d1 execute "$DB_NAME" --remote --json \
  --config wrangler.d1-backup.jsonc \
  --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")"
for table in categories dishes media menu_snapshots restaurant_users restaurants sessions users; do
  echo "$SCHEMA_JSON" | jq -e --arg table "$table" \
    '[.. | objects | .name? // empty] | any(. == $table)' >/dev/null || {
      echo "Restored database is missing expected table: $table" >&2
      exit 1
    }
done
echo "$SCHEMA_JSON" | jq -r '[.. | objects | .name? // empty] | unique | join(", ")'

echo "Checking that restored application tables are queryable."
COUNTS_JSON="$(npx wrangler d1 execute "$DB_NAME" --remote --json \
  --config wrangler.d1-backup.jsonc \
  --command "SELECT (SELECT COUNT(*) FROM restaurants) AS restaurants, (SELECT COUNT(*) FROM categories) AS categories, (SELECT COUNT(*) FROM dishes) AS dishes, (SELECT COUNT(*) FROM media) AS media, (SELECT COUNT(*) FROM users) AS users;")"
echo "$COUNTS_JSON" | jq -e \
  '[.. | objects | select(has("restaurants") and has("categories") and has("dishes") and has("media") and has("users"))] | length > 0' >/dev/null
echo "$COUNTS_JSON" | jq '[.. | objects | select(has("restaurants") and has("categories") and has("dishes") and has("media") and has("users"))] | .[0]'

echo "PASS: the real Production D1 SQL backup restored successfully into a separate disposable D1 database."
