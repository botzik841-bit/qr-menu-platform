# QR Menu Platform

Мультиарендная QR-menu платформа на Cloudflare Workers, D1 и R2.

## Текущее состояние ветки `feature/platform-v2`

- `/` и `/cartel` сохраняют существующее меню CARTEL.
- Активные рестораны открываются по адресу `/{slug}` через общую мобильную страницу `public/menu.html`.
- Публичный API: `GET /api/public/{slug}/menu`.
- Платформенное создание ресторана и владельца: `/platform-admin` (требуется `ADMIN_TOKEN`).
- Вход владельца: `/login`; панель управления: `/dashboard`.
- Пароли хранятся как PBKDF2-SHA-256 hashes; сессии — как SHA-256 hashes случайных токенов в D1.
- Владелец видит и редактирует только рестораны, назначенные ему через `restaurant_users`.
- При редактировании сохраняются ID блюд; фото блюд хранятся в R2 и входят в публичный снимок меню.
- CI запускает интеграционные тесты с локальной D1 и миграциями; production `main` не меняется.

## Cloudflare bindings

- D1 binding `DB`: база `qr-menu-platform-dev`.
- R2 binding `MEDIA`: bucket `qr-menu-platform-media-dev`.
- Preview workflow создаёт этот dev bucket, если его ещё нет.
- Миграция `0003_media_dish.sql` добавляет связь фотографии с блюдом; Preview workflow автоматически применяет ожидающие миграции к dev D1.
- Worker secret `ADMIN_TOKEN` устанавливается из GitHub secret `PREVIEW_ADMIN_TOKEN` (минимум 32 символа). Никогда не хранить его в репозитории или frontend.

## API для платформенного администратора

Все маршруты `/api/admin/*` требуют `Authorization: Bearer <ADMIN_TOKEN>`.

- `POST /api/admin/restaurants` — создать ресторан (`slug`, `name`, необязательно `currency`, `timezone`).
- `POST /api/admin/restaurants/{slug}/owner` — назначить владельца (`email`, `password`, минимум 12 символов).
- `POST /api/admin/restaurants/{slug}/categories` — добавить категорию.
- `POST /api/admin/restaurants/{slug}/categories/{categoryId}/dishes` — добавить блюда.
- `PUT /api/admin/restaurants/{slug}/menu` — заменить меню ресторана целиком.

## API владельца

Требует активную сессию из HttpOnly cookie.

- `GET /api/owner` — список назначенных ресторанов.
- `GET /api/owner/{slug}` — получить меню и ID блюд для редактора.
- `PUT /api/owner/{slug}/menu` — сохранить категории и блюда.
- `POST /api/owner/{slug}/media` — загрузить фото блюда (`file`, `dish_id`, необязательно `alt_text`; JPEG/PNG/WebP, до 5 MB).
- `DELETE /api/owner/{slug}/media/{mediaId}` — удалить фото блюда.
- Владелец может скрывать/показывать категории и блюда, менять их порядок; скрытые элементы остаются доступными в редакторе.
- `POST /api/auth/login` и `POST /api/auth/logout` — вход и выход.
- `POST /api/auth/password` — смена пароля из активной сессии (требует текущий пароль и новый пароль длиной 12–200 символов); остальные активные сессии пользователя завершаются.

## Публикация

- `main` — production; не изменять и не деплоить без отдельного явного подтверждения.
- `feature/platform-v2` — текущая рабочая ветка.
- Перед Preview необходимо добавить GitHub variable и secrets, перечисленные ниже. Bucket, pending D1 migrations и Worker secret workflow настраивает автоматически.
- Не применять альтернативную схему БД из независимого аудита: проект использует `migrations/0001_init.sql`, `0002_seed_cartel.sql` и `0003_media_dish.sql`.

## CI

GitHub Actions выполняет `npm install` и `npm test` на Node.js 22. Локальная установка Node.js для пользователя не требуется.
Для автоматической Preview-публикации в GitHub Repository Settings добавьте:
- Repository variable `CLOUDFLARE_PREVIEW_DEPLOY=true`.
- Secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PREVIEW_ADMIN_TOKEN` (последний — не короче 32 символов).
- Cloudflare API token должен иметь права Workers Scripts:Edit, D1:Edit и R2:Edit для dev-аккаунта.

После этого каждый push в `feature/platform-v2` создаёт/проверяет dev R2 bucket, применяет только ожидающие миграции к `qr-menu-platform-dev`, устанавливает Preview `ADMIN_TOKEN` и выкладывает отдельный Worker `dev-qr-menu-platform`. Production Worker `qr-menu-platform` workflow не затрагивает.

Если Preview workflow был пропущен до добавления variable/secrets, достаточно нового push в `feature/platform-v2`, чтобы запустить его повторно. Этот коммит используется для такого повторного запуска.
