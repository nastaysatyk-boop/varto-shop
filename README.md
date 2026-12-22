# ВАРТО — інтернет-магазин

Магазин побудований на Cloudflare Workers, Static Assets і D1.

- Вітрина: https://divine-hat-e7ac.varto-shop.workers.dev/
- Сторінка стану каталогу: https://divine-hat-e7ac.varto-shop.workers.dev/catalog-import.html
- Каталог постачальника імпортується через GitHub Actions → **Import supplier catalog**.
- Замовлення перевіряються за актуальним фідом і надходять власнику в Telegram для ручного оформлення в DROPS. Автоматичне оформлення в постачальника вимкнене.

## Секрети

Потрібні секрети Cloudflare Worker: `DROPS_API_TOKEN`, `TELEGRAM_BOT_TOKEN`, `CATALOG_IMPORT_KEY`.

У GitHub Actions також має бути секрет `CATALOG_IMPORT_KEY`, ідентичний значенню у Cloudflare Worker. Не зберігайте секрети у файлах репозиторію.

## Перевірки

Під час кожного push у `main` GitHub Actions перевіряє синтаксис Worker, вітрини та імпортера, наявність XML-парсера і відповідність основних API-маршрутів.

Детальні правила роботи та безпечного імпорту описані у файлі `ІНСТРУКЦІЯ.txt`.
