-- Versioned commercial offers. Never change existing tenant terms.
ALTER TABLE restaurants ADD COLUMN offer_version INTEGER NOT NULL DEFAULT 1 CHECK(offer_version IN (1,3));

DROP TRIGGER restaurant_plan_insert_guard;
DROP TRIGGER restaurant_plan_update_guard;

CREATE TRIGGER restaurant_plan_insert_guard BEFORE INSERT ON restaurants
WHEN NOT COALESCE((
 (NEW.offer_version=1 AND (NEW.plan_key IS NULL OR
  (NEW.plan_key='start' AND NEW.cart_enabled=0 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')))
 OR (NEW.offer_version=3 AND (
  (NEW.plan_key IS NULL AND NEW.cart_enabled=0 AND NEW.analytics_level='off' AND NEW.template_key='minimal') OR
  (NEW.plan_key='start' AND NEW.cart_enabled=1 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')))
),0)
BEGIN SELECT RAISE(ABORT,'plan_features_mismatch'); END;

CREATE TRIGGER restaurant_plan_update_guard BEFORE UPDATE OF offer_version,plan_key,cart_enabled,analytics_level,template_key ON restaurants
WHEN NOT COALESCE((
 (NEW.offer_version=1 AND (NEW.plan_key IS NULL OR
  (NEW.plan_key='start' AND NEW.cart_enabled=0 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')))
 OR (NEW.offer_version=3 AND (
  (NEW.plan_key IS NULL AND NEW.cart_enabled=0 AND NEW.analytics_level='off' AND NEW.template_key='minimal') OR
  (NEW.plan_key='start' AND NEW.cart_enabled=1 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')))
),0)
BEGIN SELECT RAISE(ABORT,'plan_features_mismatch'); END;

-- An offer version is immutable: no automatic repricing or contract migration.
CREATE TRIGGER restaurant_offer_version_guard BEFORE UPDATE OF offer_version ON restaurants
WHEN OLD.offer_version<>NEW.offer_version
BEGIN SELECT RAISE(ABORT,'offer_version_locked'); END;

-- Reject over-limit downgrades without deleting existing dishes. SQLite writes
-- and D1 batches are atomic; a concurrent admin or owner cannot bypass the cap.
CREATE TRIGGER restaurant_dish_limit_guard BEFORE UPDATE OF plan_key,offer_version ON restaurants
WHEN NEW.offer_version=3 AND (SELECT COUNT(*) FROM dishes WHERE restaurant_id=NEW.id)>
 CASE NEW.plan_key WHEN 'start' THEN 100 WHEN 'business' THEN 300 WHEN 'premium' THEN 500 ELSE 15 END
BEGIN SELECT RAISE(ABORT,'dish_limit_exceeded'); END;

CREATE TRIGGER dish_offer_limit_insert AFTER INSERT ON dishes
WHEN EXISTS(SELECT 1 FROM restaurants r WHERE r.id=NEW.restaurant_id AND r.offer_version=3
 AND (SELECT COUNT(*) FROM dishes WHERE restaurant_id=NEW.restaurant_id)>
 CASE r.plan_key WHEN 'start' THEN 100 WHEN 'business' THEN 300 WHEN 'premium' THEN 500 ELSE 15 END)
BEGIN SELECT RAISE(ABORT,'dish_limit_exceeded'); END;
