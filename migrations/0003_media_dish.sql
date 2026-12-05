-- Associate uploaded menu photos with dishes without changing existing media records.
ALTER TABLE media ADD COLUMN dish_id TEXT;
CREATE INDEX IF NOT EXISTS idx_media_dish ON media(restaurant_id, dish_id);
