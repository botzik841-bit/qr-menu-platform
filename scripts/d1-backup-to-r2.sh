#!/usr/bin/env bash
set -euo pipefail

: "${DB_NAME:?DB_NAME is required}"
: "${WRANGLER_CONFIG:?WRANGLER_CONFIG is required}"
: "${R2_BUCKET:?R2_BUCKET is required}"

STAMP="$(date -u +%Y/%m/%d)"
RUN_ID="${GITHUB_RUN_ID:-manual-$(date -u +%Y%m%dT%H%M%SZ)}"
PREFIX="${BACKUP_PREFIX:-d1/$STAMP/$RUN_ID}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

DUMP_FILE="$TMP_DIR/$DB_NAME.sql"
VERIFY_FILE="$TMP_DIR/$DB_NAME.verify.sql"
CHECKSUM_FILE="$TMP_DIR/$DB_NAME.sql.sha256"
MANIFEST_FILE="$TMP_DIR/manifest.json"

echo "Exporting D1 database '$DB_NAME' (read-only) to a local SQL snapshot"
if ! npx wrangler d1 export "$DB_NAME" --remote --skip-confirmation --config "$WRANGLER_CONFIG" --output "$DUMP_FILE" > "$TMP_DIR/export.log" 2>&1; then
  sed -E 's#https://[^[:space:]]+#<signed-export-url-redacted>#g' "$TMP_DIR/export.log" >&2
  exit 1
fi

test -s "$DUMP_FILE"
if ! grep -Eq 'CREATE TABLE|INSERT INTO' "$DUMP_FILE"; then
  echo "Export does not contain recognizable SQLite schema/data statements"
  exit 1
fi

sha256sum "$DUMP_FILE" > "$CHECKSUM_FILE"
HASH="$(cut -d ' ' -f 1 "$CHECKSUM_FILE")"
BYTES="$(wc -c < "$DUMP_FILE" | tr -d ' ')"
cat > "$MANIFEST_FILE" <<EOF
{
  "database": "$DB_NAME",
  "createdAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "runId": "$RUN_ID",
  "object": "$PREFIX/$DB_NAME.sql",
  "sha256": "$HASH",
  "bytes": $BYTES,
  "format": "sqlite-sql-export"
}
EOF

echo "Uploading snapshot, checksum and manifest to R2 bucket '$R2_BUCKET'"
npx wrangler r2 object put "$R2_BUCKET/$PREFIX/$DB_NAME.sql" --remote --file "$DUMP_FILE"
npx wrangler r2 object put "$R2_BUCKET/$PREFIX/$DB_NAME.sql.sha256" --remote --file "$CHECKSUM_FILE"
npx wrangler r2 object put "$R2_BUCKET/$PREFIX/manifest.json" --remote --file "$MANIFEST_FILE"

echo "Downloading the SQL snapshot back from R2 for checksum verification"
npx wrangler r2 object get "$R2_BUCKET/$PREFIX/$DB_NAME.sql" --remote --file "$VERIFY_FILE"
DOWNLOADED_HASH="$(sha256sum "$VERIFY_FILE" | cut -d ' ' -f 1)"
test "$HASH" = "$DOWNLOADED_HASH"

echo "D1 backup verified: bucket=$R2_BUCKET key=$PREFIX/$DB_NAME.sql bytes=$BYTES sha256=$HASH"
