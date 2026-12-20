// Builds menu_snapshots.menu_json inside D1, so that data changes and the snapshot
// can be committed together in one env.DB.batch([...]) transaction.
// Output shape = shape of the existing Cartel snapshot (migrations/0002_seed_cartel.sql):
// { restaurant: {id: <slug>, name, currency}, sections: [{id, title, group, items: [[name, price, weight, description, tag], ...]}] }
export const SNAPSHOT_SQL = `
INSERT INTO menu_snapshots (restaurant_id, version, menu_json, updated_at)
SELECT r.id, 1,
  json_object(
    'restaurant', json_object('id', r.slug, 'name', r.name, 'currency', r.currency, 'template_key', r.template_key),
    'sections', json(COALESCE((
      SELECT json_group_array(json(sec)) FROM (
        SELECT json_object(
          'id', c.id,
          'title', c.title,
          'group', c.group_key,
          'items', json(COALESCE((
            SELECT json_group_array(json(itm)) FROM (
              SELECT CASE WHEN EXISTS (
                SELECT 1 FROM media m WHERE m.restaurant_id = d.restaurant_id AND m.dish_id = d.id
              ) THEN json_array(
                d.name,
                CASE WHEN d.price IS NULL OR trim(d.price) = '' THEN NULL
                     WHEN trim(d.price) GLOB '*[^0-9.]*'
                       OR trim(d.price) GLOB '*.*.*'
                       OR trim(d.price) NOT GLOB '*[0-9]*' THEN d.price
                     WHEN CAST(trim(d.price) AS REAL) = CAST(trim(d.price) AS INTEGER)
                       THEN CAST(d.price AS INTEGER)
                     ELSE d.price END,
                d.weight, d.description, d.tag,
                (SELECT '/media/' || r.slug || '/' || m.id FROM media m
                 WHERE m.restaurant_id = d.restaurant_id AND m.dish_id = d.id
                 ORDER BY m.created_at DESC LIMIT 1),
                d.id, d.is_available
              ) ELSE json_array(
                d.name,
                CASE WHEN d.price IS NULL OR trim(d.price) = '' THEN NULL
                     WHEN trim(d.price) GLOB '*[^0-9.]*'
                       OR trim(d.price) GLOB '*.*.*'
                       OR trim(d.price) NOT GLOB '*[0-9]*' THEN d.price
                     WHEN CAST(trim(d.price) AS REAL) = CAST(trim(d.price) AS INTEGER)
                       THEN CAST(d.price AS INTEGER)
                     ELSE d.price END,
                d.weight, d.description, d.tag, NULL, d.id, d.is_available
              ) END AS itm
              FROM dishes d
              WHERE d.restaurant_id = r.id AND d.category_id = c.id AND d.is_available = 1
              ORDER BY d.sort_order, d.id)
          ), '[]'))) AS sec
        FROM categories c
        WHERE c.restaurant_id = r.id AND c.is_visible = 1
        ORDER BY c.sort_order, c.id)
    ), '[]'))),
  CURRENT_TIMESTAMP
FROM restaurants r
WHERE r.id = ?1
ON CONFLICT(restaurant_id) DO UPDATE SET
  menu_json = excluded.menu_json,
  version = menu_snapshots.version + 1,
  updated_at = CURRENT_TIMESTAMP`;

export function snapshotStatement(db, restaurantId) {
  return db.prepare(SNAPSHOT_SQL).bind(restaurantId);
}