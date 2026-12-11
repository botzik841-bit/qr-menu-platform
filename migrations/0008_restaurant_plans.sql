-- Existing tenants keep their current access until an administrator assigns a plan.
ALTER TABLE restaurants ADD COLUMN plan_key TEXT DEFAULT NULL
  CHECK (plan_key IS NULL OR plan_key IN ('start','business','premium'));

-- Managed plans cannot drift from the corresponding feature flags.
CREATE TRIGGER restaurant_plan_insert_guard BEFORE INSERT ON restaurants
WHEN NEW.plan_key IS NOT NULL AND NOT (
  (NEW.plan_key='start' AND NEW.cart_enabled=0 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')
)
BEGIN
  SELECT RAISE(ABORT,'plan_features_mismatch');
END;

CREATE TRIGGER restaurant_plan_update_guard BEFORE UPDATE OF plan_key,cart_enabled,analytics_level ON restaurants
WHEN NEW.plan_key IS NOT NULL AND NOT (
  (NEW.plan_key='start' AND NEW.cart_enabled=0 AND NEW.analytics_level='off') OR
  (NEW.plan_key='business' AND NEW.cart_enabled=1 AND NEW.analytics_level='basic') OR
  (NEW.plan_key='premium' AND NEW.cart_enabled=1 AND NEW.analytics_level='advanced')
)
BEGIN
  SELECT RAISE(ABORT,'plan_features_mismatch');
END;
