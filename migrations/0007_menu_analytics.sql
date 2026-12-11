-- Optional per-restaurant anonymous analytics. Existing menus remain disabled.
ALTER TABLE restaurants ADD COLUMN analytics_level TEXT NOT NULL DEFAULT 'off'
  CHECK (analytics_level IN ('off','basic','advanced'));

-- Local calendar buckets, not visitor records. Views use hours 0..23;
-- category clicks and cart additions use hour -1 (daily buckets).
CREATE TABLE IF NOT EXISTS menu_analytics (
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  hour INTEGER NOT NULL CHECK (hour BETWEEN -1 AND 23),
  kind TEXT NOT NULL CHECK (kind IN ('view','category','cart_add')),
  subject_id TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1 CHECK (count >= 0),
  PRIMARY KEY (restaurant_id, day, hour, kind, subject_id)
);
