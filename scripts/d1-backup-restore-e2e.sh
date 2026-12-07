#!/usr/bin/env bash
set -euo pipefail

: "$CLOUDFLARE_API_TOKEN"
: "$CLOUDFLARE_ACCOUNT_ID"
: "$D1_EXPORT_TOKEN"
: "$GITHUB_RUN_ID"

API="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID"
BUCKET="qr-menu-platform-media-backup-prod"
MANIFEST_KEY="snapshots/d1/2026-12-07T14-45-45-063Z-cf_4a57dd37b49916f799e3596b0cae535e47fd3315dcb79b1a37dbf04f7527e3b2.sql.json"
DB_NAME="qr-menu-d1-restore-e2e-$GITHUB_RUN_ID"
WORK_DIR="$(mktemp -d)"
DB_ID=""

cleanup() {
  local exit_code=$?
  trap - EXIT
  if [[ -n "$DB_ID" ]]; then
    echo "Deleting disposable D1 database: $DB_NAME"
    local delete_response
    delete_response="$(curl --silent --show-error --request DELETE \
      --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
      "$API/d1/database/$DB_ID")"
    if ! echo "$delete_response" | jq -e '.success == true' >/dev/null; then
      echo "ERROR: disposable D1 cleanup failed; database ID: $DB_ID" >&2
      echo "$delete_response" | jq '{success, errors, messages}' >&2 || true
      exit_code=1
    else
      echo "Disposable D1 database deleted."
    fi
  fi
  rm -rf "$WORK_DIR"
  exit "$exit_code"
}
trap cleanup EXIT

echo "Downloading the verified Production backup manifest from private R2."
npx wrangler r2 object get "$BUCKET/$MANIFEST_KEY" --file "$WORK_DIR/manifest.json" --remote --config wrangler.d1-backup.jsonc
BACKUP_KEY="$(jq -er '.key' "$WORK_DIR/manifest.json")"
EXPECTED_SIZE="$(jq -er '.size' "$WORK_DIR/manifest.json")"
EXPECTED_DB_ID="$(jq -er '.databaseId' "$WORK_DIR/manifest.json")"
[[ "$BACKUP_KEY" == snapshots/d1/*.sql ]] || { echo "Unexpected backup object key" >&2; exit 1; }
[[ "$EXPECTED_DB_ID" == "96dacfe1-798f-43c8-8813-2061bd5a20de" ]] || { echo "Manifest does not identify configured Production D1" >&2; exit 1; }

echo "Downloading SQL backup from private R2: $BACKUP_KEY"
npx wrangler r2 object get "$BUCKET/$BACKUP_KEY" --file "$WORK_DIR/production-backup.sql" --remote --config wrangler.d1-backup.jsonc
ACTUAL_SIZE="$(wc -c < "$WORK_DIR/production-backup.sql" | tr -d ' ')"
[[ "$ACTUAL_SIZE" == "$EXPECTED_SIZE" ]] || { echo "Backup size mismatch: expected $EXPECTED_SIZE, got $ACTUAL_SIZE" >&2; exit 1; }
ETAG="$(md5sum "$WORK_DIR/production-backup.sql" | awk '{print $1}')"
echo "Backup downloaded and size-checked: $ACTUAL_SIZE bytes."

echo "Creating an isolated disposable D1 database in the EU."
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
echo "Disposable database created: $DB_NAME ($DB_ID)"

echo "Initializing Cloudflare D1 import into the disposable database."
INIT_RESPONSE="$(curl --silent --show-error --request POST \
  --header "Authorization: Bearer $D1_EXPORT_TOKEN" \
  --header "Content-Type: application/json" \
  --data "$(jq -n --arg etag "$ETAG" '{action:"init",etag:$etag}')" \
  "$API/d1/database/$DB_ID/import")"
if ! echo "$INIT_RESPONSE" | jq -e '.success == true' >/dev/null; then
  echo "$INIT_RESPONSE" | jq '{success, errors, messages, result: {error: .result.error}}' >&2
  exit 1
fi

UPLOAD_URL="$(echo "$INIT_RESPONSE" | jq -r '.result.upload_url // empty')"
FILENAME="$(echo "$INIT_RESPONSE" | jq -r '.result.filename // empty')"
IMPORT_RESPONSE="$INIT_RESPONSE"
if [[ -n "$UPLOAD_URL" ]]; then
  [[ -n "$FILENAME" ]] || { echo "D1 import init omitted filename" >&2; exit 1; }
  echo "Uploading SQL to Cloudflare's temporary import URL."
  UPLOAD_STATUS="$(curl --silent --show-error --output "$WORK_DIR/upload-response.txt" \
    --dump-header "$WORK_DIR/upload-headers.txt" --write-out '%{http_code}' \
    --request PUT --header "Content-Length: $ACTUAL_SIZE" \
    --data-binary "@$WORK_DIR/production-backup.sql" "$UPLOAD_URL")"
  [[ "$UPLOAD_STATUS" == "200" ]] || { echo "D1 import upload failed with HTTP $UPLOAD_STATUS" >&2; cat "$WORK_DIR/upload-response.txt" >&2; exit 1; }
  UPLOAD_ETAG="$(awk 'tolower($1)=="etag:" {gsub(/\r/,"",$2); gsub(/^"|"$/,"",$2); print $2}' "$WORK_DIR/upload-headers.txt" | tail -n 1)"
  [[ "$UPLOAD_ETAG" == "$ETAG" ]] || { echo "D1 import upload ETag mismatch" >&2; exit 1; }
  IMPORT_RESPONSE="$(curl --silent --show-error --request POST \
    --header "Authorization: Bearer $D1_EXPORT_TOKEN" \
    --header "Content-Type: application/json" \
    --data "$(jq -n --arg etag "$ETAG" --arg filename "$FILENAME" '{action:"ingest",etag:$etag,filename:$filename}')" \
    "$API/d1/database/$DB_ID/import")"
  if ! echo "$IMPORT_RESPONSE" | jq -e '.success == true' >/dev/null; then
    echo "$IMPORT_RESPONSE" | jq '{success, errors, messages, result: {error: .result.error}}' >&2
    exit 1
  fi
else
  echo "Cloudflare already has this file staged for the disposable database."
fi

STATUS="$(echo "$IMPORT_RESPONSE" | jq -r '.result.status // "pending"')"
BOOKMARK="$(echo "$IMPORT_RESPONSE" | jq -r '.result.at_bookmark // empty')"
for attempt in $(seq 1 120); do
  [[ "$STATUS" == "complete" ]] && break
  if [[ "$STATUS" == "error" ]]; then
    echo "$IMPORT_RESPONSE" | jq '{status: .result.status, error: .result.error, messages: .result.messages}' >&2
    exit 1
  fi
  [[ -n "$BOOKMARK" ]] || { echo "D1 import did not return a polling bookmark" >&2; exit 1; }
  sleep 5
  IMPORT_RESPONSE="$(curl --silent --show-error --request POST \
    --header "Authorization: Bearer $D1_EXPORT_TOKEN" \
    --header "Content-Type: application/json" \
    --data "$(jq -n --arg bookmark "$BOOKMARK" '{action:"poll",current_bookmark:$bookmark}')" \
    "$API/d1/database/$DB_ID/import")"
  if ! echo "$IMPORT_RESPONSE" | jq -e '.success == true' >/dev/null; then
    echo "$IMPORT_RESPONSE" | jq '{success, errors, messages, result: {error: .result.error}}' >&2
    exit 1
  fi
  STATUS="$(echo "$IMPORT_RESPONSE" | jq -r '.result.status // "pending"')"
  BOOKMARK="$(echo "$IMPORT_RESPONSE" | jq -r '.result.at_bookmark // empty')"
  echo "Disposable D1 import status: $STATUS (poll $attempt/120)"
done
[[ "$STATUS" == "complete" ]] || { echo "Timed out waiting for D1 import to complete" >&2; exit 1; }
echo "$IMPORT_RESPONSE" | jq '{status: .result.status, num_queries: .result.result.num_queries, rows_written: .result.result.meta.rows_written, size_after: .result.result.meta.size_after}'

echo "Verifying restored application schema on the disposable database."
QUERY_RESPONSE="$(curl --silent --show-error --request POST \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{"sql":"SELECT name FROM sqlite_master WHERE type = '\''table'\'' AND name NOT LIKE '\''sqlite_%'\'' ORDER BY name"}' \
  "$API/d1/database/$DB_ID/query")"
if ! echo "$QUERY_RESPONSE" | jq -e '.success == true' >/dev/null; then
  echo "$QUERY_RESPONSE" | jq '{success, errors, messages}' >&2
  exit 1
fi
for table in categories dishes media menu_snapshots restaurant_users restaurants sessions users; do
  echo "$QUERY_RESPONSE" | jq -e --arg table "$table" 'any(.result[]?.results[]?; .name == $table)' >/dev/null || {
    echo "Restored backup is missing expected application table: $table" >&2
    exit 1
  }
done
echo "$QUERY_RESPONSE" | jq -r '[.result[]?.results[]?.name] | unique | join(", ")'

COUNTS_RESPONSE="$(curl --silent --show-error --request POST \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{"sql":"SELECT (SELECT COUNT(*) FROM restaurants) AS restaurants, (SELECT COUNT(*) FROM categories) AS categories, (SELECT COUNT(*) FROM dishes) AS dishes, (SELECT COUNT(*) FROM media) AS media, (SELECT COUNT(*) FROM users) AS users"}' \
  "$API/d1/database/$DB_ID/query")"
if ! echo "$COUNTS_RESPONSE" | jq -e '.success == true and (.result[0].results[0] | has("restaurants") and has("categories") and has("dishes") and has("media") and has("users"))' >/dev/null; then
  echo "$COUNTS_RESPONSE" | jq '{success, errors, messages}' >&2
  exit 1
fi
echo "Restored table row counts:"
echo "$COUNTS_RESPONSE" | jq '.result[0].results[0]'

echo "PASS: Production D1 SQL backup restored into an isolated disposable D1; schema and read queries passed."
