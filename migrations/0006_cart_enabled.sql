ALTER TABLE restaurants ADD COLUMN cart_enabled INTEGER NOT NULL DEFAULT 0 CHECK (cart_enabled IN (0, 1));
