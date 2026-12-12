# Browser-only menu import and analytics safety

## Import dishes without Excel
In owner dashboard, open "Редактор меню" and "Добавить меню списком".
Paste plain text:
```text
[Кухня: Закуски]
Брускетта | 390 | 180 г | Томаты и базилик
Буррата | 650 | 220 г
[Бар: Напитки]
Лимонад | 290 | 300 мл
```
Each dish uses name | whole numeric price | optional weight | optional description | optional tag. No guessing prices or allergens. Existing matching categories are reused; new ones are added. Duplicate dish names within matching categories are rejected, not silently updated. First inspect, then add to editor, then save menu explicitly. Existing IDs, dishes and photos are preserved. Up to 50 categories, 1000 dishes and 256 KiB JSON total; this is not an arbitrary PDF or OCR importer.

Bulk photo review uses local thumbnails (not uploaded until confirmation), exact unambiguous filename matching, manual assignment and one target restaurant per batch. Source photos are not altered. Limit 40 photos, 5 MiB each. Thumbnail generation does not require a paid AI API. New uploads (single and bulk) are decoded locally, limited to 1600 px on the longest side and encoded as WebP at quality 0.84 where supported. Small photos (at most 350 KiB and 1600 px) remain unchanged; when dimensions already fit, the smaller original is retained if encoding would increase size. PNG/JPEG fallback preserves transparency for non-JPEG inputs. Original files on the device and existing stored images are not changed. Corrupt or oversized files are rejected; compression is lossy and output size depends on content. No animation preservation is promised for large animated files. Server-side 5 MiB/40 MP input validation remains unchanged. The dashboard displays actual bytes before and after successful uploads. Client-side optimization is not a storage quota or an API-level guarantee.

## Analytics
Rate limits: 20 view events and 120 category/cart actions per minute per connecting IP (global across tenant slugs, separate namespaces). The IP is passed to Cloudflare's rate limiter only; no IP or identity stored in our analytics database. Limits are approximate and per edge location; shared Wi-Fi can undercount legitimate events, distributed bots may still inflate counts. Missing/unavailable binding fails closed for analytics only; menu remains usable. Events must still pass origin, subject and tier validation. Preview and Production have distinct namespaces. Production deployment is not authorized by this change.

Admin/owner JSON and photo uploads have bounded byte reads even when content-length is absent. Legacy Cartel owner mutations are locked to avoid lossy snapshot replacement. No new paid service or dependency.
