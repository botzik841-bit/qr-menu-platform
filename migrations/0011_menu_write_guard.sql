-- Transaction-local optimistic concurrency guard.
-- Every guarded batch inserts one assertion row, then removes it before commit.
-- A failed CHECK rolls back the entire D1 batch, including menu/media changes.
CREATE TABLE menu_write_guards (
  restaurant_id TEXT PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  expected_version INTEGER NOT NULL,
  actual_version INTEGER NOT NULL,
  CONSTRAINT menu_revision_conflict CHECK(expected_version = actual_version)
);
