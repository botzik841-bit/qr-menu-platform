#!/usr/bin/env bash
set -euo pipefail

DB_NAME="qr-menu-d1-restore-e2e-${GITHUB_RUN_ID:?GITHUB_RUN_ID is required}"
CREATED=0

cleanup() {
  if [ "$CREATED" -eq 1 ]; then
    npx wrangler d1 delete "$DB_NAME" --skip-confirmation || true
  fi
}
trap cleanup EXIT

echo "Creating disposable D1 database: $DB_NAME"
npx wrangler d1 create "$DB_NAME" --location eeur
CREATED=1

npx wrangler d1 execute "$DB_NAME" --remote --command "CREATE TABLE restore_probe (id INTEGER PRIMARY KEY, marker TEXT NOT NULL); INSERT INTO restore_probe(marker) VALUES ('before');"

BOOKMARK_OUTPUT="$(npx wrangler d1 time-travel info "$DB_NAME")"
printf '%s\n' "$BOOKMARK_OUTPUT"
BOOKMARK="$(printf '%s\n' "$BOOKMARK_OUTPUT" | sed -n "s/.*current bookmark is '\([^']*\)'.*/\1/p" | head -n 1)"
if [ -z "$BOOKMARK" ]; then
  echo "Could not obtain a D1 Time Travel bookmark for the disposable database"
  exit 1
fi

echo "Bookmark captured before the second row: $BOOKMARK"
npx wrangler d1 execute "$DB_NAME" --remote --command "INSERT INTO restore_probe(marker) VALUES ('after');"

BEFORE_JSON="$(npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT COUNT(*) AS total_rows FROM restore_probe;")"
echo "$BEFORE_JSON"
echo "$BEFORE_JSON" | jq -e '[.. | objects | .total_rows? // empty] | any(. == 2)'

echo "Restoring only the disposable database to its saved bookmark"
printf 'y\n' | npx wrangler d1 time-travel restore "$DB_NAME" --bookmark="$BOOKMARK"

AFTER_JSON="$(npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT COUNT(*) AS total_rows FROM restore_probe;")"
echo "$AFTER_JSON"
echo "$AFTER_JSON" | jq -e '[.. | objects | .total_rows? // empty] | any(. == 1)'

REMOVED_JSON="$(npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT COUNT(*) AS after_rows FROM restore_probe WHERE marker = 'after';")"
echo "$REMOVED_JSON"
echo "$REMOVED_JSON" | jq -e '[.. | objects | .after_rows? // empty] | any(. == 0)'

echo "D1 Time Travel restore E2E passed; disposable database will now be deleted."
