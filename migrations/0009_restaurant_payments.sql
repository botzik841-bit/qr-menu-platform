-- Payment records are manual confirmations of money already received, in RUB.
-- No existing restaurant is charged or enrolled by this migration.
CREATE TABLE restaurant_payments (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('connection','renewal')),
  plan_key TEXT NOT NULL CHECK(plan_key IN ('start','business','premium')),
  amount_rub INTEGER NOT NULL CHECK(amount_rub > 0),
  paid_on TEXT NOT NULL,
  service_from TEXT NOT NULL,
  service_until TEXT NOT NULL CHECK(service_until > service_from),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(restaurant_id,service_from)
);
CREATE UNIQUE INDEX idx_payment_connection ON restaurant_payments(restaurant_id) WHERE kind='connection';
CREATE INDEX idx_payment_date ON restaurant_payments(paid_on);
CREATE INDEX idx_payment_restaurant_until ON restaurant_payments(restaurant_id,service_until);
