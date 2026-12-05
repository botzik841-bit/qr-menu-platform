# QR Menu Platform

Мультиарендная платформа QR-меню на Cloudflare Workers. Один Worker обслуживает разные рестораны по постоянным slug-адресам; дизайн меню выбирается через template, данные хранятся отдельно.

## Текущее состояние

- Рабочий интерфейс CARTEL сохранён в `public/index.html`.
- Публичные файлы деплоя находятся только в `public/`; исходные файлы в корне репозитория не входят в Static Assets.
- Worker находится в `src/index.js`.
- `/cartel` и `/` открывают меню CARTEL.
- Меню загружается через `GET /api/public/:slug/menu`.
- Пока D1 не подключена, API использует публичный JSON CARTEL как временный fallback.
- Если D1 подключена, API читает опубликованный снимок из `menu_snapshots`.
- Неизвестные slug возвращают настоящий HTTP 404.
- Схема БД: `migrations/0001_init.sql`.
- Начальные данные CARTEL: `migrations/0002_seed_cartel.sql`.

## Структура

```
src/index.js                  Worker routes and public API
public/index.html             CARTEL menu template
public/menus/cartel.json      Temporary public menu data
public/demo/index.html        Demo placeholder
migrations/0001_init.sql      D1 schema
migrations/0002_seed_cartel.sql  Initial CARTEL data and snapshot
menus/cartel.json             Original/private import source
index.html                    Original source copy
wrangler.jsonc                Worker and Static Assets configuration
```

## Локальная разработка

Требуется Node.js LTS.

```bash
npm install
npx wrangler dev
```

Локальные проверки:
- `http://localhost:8787/api/health`
- `http://localhost:8787/cartel`
- `http://localhost:8787/api/public/cartel/menu`
- `http://localhost:8787/not-a-restaurant` — должен вернуть 404.

## D1 database

D1 пока не привязана к Worker. После создания базы в Cloudflare:

1. Добавить в `wrangler.jsonc` binding с именем `DB`, именем базы и её database_id.
2. Применить миграции:

```bash
npx wrangler d1 migrations apply DB --remote
```

3. Проверить `GET /api/public/cartel/menu`. При наличии binding Worker будет читать активный ресторан из D1 и отдавать `menu_snapshots.menu_json`.

Не добавляйте секреты, API-токены или пароли в репозиторий.

## Ветки и публикация

- `main` — production. Не изменять и не деплоить без отдельного подтверждения владельца проекта.
- `dev` — Cloudflare Preview branch.
- `feature/platform-v2` — рабочая ветка разработки.

Проверяйте изменения в Preview. Переход в production выполняется отдельно и только после явного согласия.

## Следующие этапы

1. Подключить D1 и проверить миграции в Preview.
2. Перевести публичный API полностью на D1 и убрать временный публичный JSON fallback.
3. Добавить R2 для фотографий.
4. Реализовать вход владельцев, серверную проверку сессии и tenant-scoped CRUD.
5. Добавить минимальную панель редактирования меню.

## Owner dashboard and media

- Bootstrap a restaurant owner through `POST /api/admin/restaurants/{slug}/owner` with JSON `{ "email": "...", "password": "at least 12 characters" }`.
- This endpoint requires the Worker secret `ADMIN_TOKEN` (at least 32 characters). Never put it in frontend code or Git.
- Owners sign in at `/login` and edit assigned restaurants at `/dashboard`.
- Create the Cloudflare R2 bucket `qr-menu-platform-media-dev` before deploying photo upload support. The Worker binding is `MEDIA`.
- Migration `0003_media_dish.sql` adds the dish association used by photo uploads. Apply it to the development D1 database before enabling the feature in Preview.
