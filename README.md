# QR Menu Platform

Мультиарендная QR-меню платформа на Cloudflare Workers. Один Worker обслуживает рестораны по постоянным slug-адресам, а данные каждого ресторана хранятся отдельно в D1.

## Текущее состояние ветки dev

- Интерфейс CARTEL находится в `public/index.html`.
- Worker API находится в `src/index.js`.
- `/` и `/cartel` открывают существующее меню CARTEL.
- `GET /api/health` проверяет доступность Worker и соединение с D1.
- `GET /api/public/:slug/menu` отдаёт снимок меню из D1. Пока CARTEL не импортирован в D1, для slug `cartel` используется существующий статический JSON.
- Неизвестные рестораны возвращают HTTP 404.
- В конфигурации ветки `dev` D1 `qr-menu-platform-dev` привязана как `DB`, в том числе в настройках Worker Previews.
- В D1 созданы таблицы схемы. Начальные данные CARTEL пока не импортированы.
- Административные API для создания ресторанов, категорий и блюд защищены заголовком `Authorization: Bearer ...`. Для работы им нужен секрет `ADMIN_API_KEY` в настройках соответствующего Preview.

## API

| Метод | Адрес | Назначение |
|---|---|---|
| GET | `/api/health` | Состояние Worker и D1 |
| GET | `/api/public/:slug/menu` | Публичное меню ресторана |
| POST | `/api/admin/restaurants` | Создать ресторан |
| POST | `/api/admin/restaurants/:slug/categories` | Создать категорию |
| POST | `/api/admin/restaurants/:slug/categories/:categoryId/dishes` | Создать блюдо |

Для нового ресторана по умолчанию используется часовой пояс `Europe/Istanbul`. Slug становится постоянной частью URL и должен содержать 2–48 строчных латинских букв, цифр или дефисов.

## Структура

```
src/index.js                    Worker routes and API
public/index.html               CARTEL menu interface
public/menus/cartel.json        CARTEL fallback menu
public/demo/index.html          Demo placeholder
migrations/0001_init.sql        D1 schema
migrations/0002_seed_cartel.sql Optional CARTEL seed data
test/worker.test.js             Worker API tests
wrangler.jsonc                  Worker, D1 and Preview configuration
```

## Локальная разработка и тесты

Требуется Node.js 22 или новее.

```bash
npm install
npm test
npx wrangler dev
```

Локальные адреса:
- `http://localhost:8787/api/health`
- `http://localhost:8787/cartel`
- `http://localhost:8787/api/public/cartel/menu`

GitHub Actions запускает `npm test` для ветки `dev` и feature-веток.

## Безопасность

- Не добавляйте API-токены, секреты или пароли в репозиторий.
- Не открывайте административные API без авторизации.
- Preview URL общедоступны по умолчанию; не размещайте там приватные данные без дополнительной защиты.

## Ветки и публикация

- `main` — production. Не изменять и не деплоить без отдельного явного подтверждения владельца.
- `dev` — текущая ветка разработки и Cloudflare Preview.
- `feature/platform-v2` — отдельная рабочая ветка.

Все текущие разработки ведутся в `dev`. Перед переносом в production требуется отдельная проверка и согласование.

## Следующие этапы

1. Проверить новую сборку Preview и результат `/api/health`.
2. Настроить `ADMIN_API_KEY` именно для Preview и проверить создание тестового ресторана.
3. Реализовать авторизацию владельцев вместо временного общего административного ключа.
4. Добавить редактирование категорий, блюд и фотографий.
5. Подключить R2 для хранения фотографий.
6. Импортировать CARTEL в D1, когда это понадобится для проверки миграции меню.
7. Создать панель управления рестораном.
