# PsychoNavigatorWeb

Веб-клиент «ПсихНавигатора» на Python 3.14, FastAPI и JavaScript. Опросники,
расчёт и хранение результатов предоставляет [PsychoNavigatorAPI](https://github.com/PavelMuslaev/PsychoNavigatorAPI).
Опросники BFI-2 и EPI доступны гостям. После входа через Telegram результат
можно сохранить, открыть или удалить из общей истории сайта и бота.
Профиль психолога, консультации, материалы и панель психолога отмечены как
разделы в разработке.

## Локальный запуск

1. Запустите PsychoNavigatorAPI по [инструкции проекта](https://github.com/PavelMuslaev/PsychoNavigatorAPI/blob/main/docs/release.md).
2. Скопируйте `.env.example` в `.env` и укажите `API_BASE_URL`, если API доступен
   по адресу, отличному от `http://127.0.0.1:8000`.
3. Выполните из корня этого репозитория:

   ```sh
   uv sync --locked
   uv run --locked uvicorn web.main:create_app --factory --host 127.0.0.1 --port 8080
   ```

4. Откройте http://127.0.0.1:8080.

## История через Telegram

В BotFather откройте Login Widget для бота «ПсихНавигатор». Добавьте
`<WEB_ORIGIN>/auth/callback` в Allowed URLs. Укажите в окружении веб-сервера:

- `WEB_ORIGIN` — внешний адрес сайта с HTTPS. Локальный HTTP доступен на loopback.
- `TELEGRAM_CLIENT_ID`, `TELEGRAM_CLIENT_SECRET` — данные OIDC-клиента из BotFather.
- `SESSION_SECRET` — уникальный случайный секрет длиной от 32 символов.
- `HISTORY_TOKEN` — тот же служебный секрет, который настроен на API и боте.

Используется [Telegram OpenID Connect](https://core.telegram.org/bots/telegram-login)
с PKCE. Веб-сервер передаёт в API Telegram ID из проверенного токена, поэтому
сайт и бот обращаются к одним записям. Служебный токен доступен только серверу.
Если параметры входа отсутствуют, можно проверить каталог, прохождение тестов
и расчёт результата без учётной записи. Ответы текущего прохождения хранятся
в памяти вкладки до обновления страницы.

Для показа утверждённого портрета укажите `PORTRAIT_PATH` — путь к JPEG,
например `private/portrait.jpg`. При отсутствии файла отображаются инициалы.
Каталог `private/` исключён из Git.

## Проверки

```sh
uv run --locked ruff check .
uv run --locked pytest
node --check web/static/app.js
```

Тесты используют подписанный тестовый токен Telegram и проверяют состояние
сессии, PKCE, изоляцию истории, передачу ответов и подтверждённое удаление.
