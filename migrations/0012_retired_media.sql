-- Keep a recovery inventory of previously published photo objects.
-- No foreign key to restaurants: the inventory survives restaurant deletion.
-- Never use this table to serve a public image or automatically purge R2.
CREATE TABLE retired_media (
  r2_key TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK(byte_size BETWEEN 1 AND 5242880),
  retired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_retired_media_date ON retired_media(retired_at);
CREATE TRIGGER record_retired_media AFTER DELETE ON media
BEGIN
  INSERT INTO retired_media(r2_key,restaurant_id,byte_size,retired_at)
  VALUES(OLD.r2_key,OLD.restaurant_id,OLD.byte_size,CURRENT_TIMESTAMP)
  ON CONFLICT(r2_key) DO UPDATE SET retired_at=excluded.retired_at;
END;
