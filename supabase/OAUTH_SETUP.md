# Настройка входа и привязки аккаунтов в Soundlex

Поддерживаются все **5 провайдеров** — **Google, Discord, Telegram (через бота без VPS), Яндекс ID и VK ID**.  
Всё работает на **бесплатном плане Supabase** без аренды серверов.

---

## Шаг 1. Обновить SQL-схему

В **Supabase Dashboard → SQL Editor** выполните целиком файл [`supabase/schema.sql`](./schema.sql).  
Он идемпотентный (можно запускать повторно поверх существующих таблиц):
- обновляет триггер `handle_new_user()` (поддержка OAuth-аватаров и защита от конфликтов `@username`);
- создаёт таблицу `public.linked_identities` (Telegram / Яндекс / VK) с RLS;
- создаёт служебную таблицу `public.social_auth_sessions` (доступ только из Edge Function).

---

## Шаг 2. Базовые настройки Supabase Auth

Откройте **Supabase → Authentication → URL Configuration**:
- В **Redirect URLs** добавьте:
  ```
  http://127.0.0.1:49321/auth/callback
  ```

Откройте **Supabase → Authentication → Sign In / Providers → User Signups**:
- Включите **Allow manual linking** (нужно для привязки Google и Discord к уже существующему `@username` аккаунту).
- Убедитесь, что **Confirm email** выключен.

---

## Шаг 3. Google и Discord (нативно в Supabase)

### Google
1. Перейдите в [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Создайте **OAuth 2.0 Client ID** (тип: *Web application*).
3. В **Authorized redirect URIs** добавьте:
   ```
   https://fcnhqohofvyvunjuqwje.supabase.co/auth/v1/callback
   ```
4. Скопируйте **Client ID** и **Client Secret** в **Supabase → Authentication → Providers → Google** и включите провайдер.

### Discord
1. Откройте [Discord Developer Portal → Applications](https://discord.com/developers/applications) (можно использовать уже созданное приложение Soundlex **`1584914664813502548`**).
2. В разделе **OAuth2 → Redirects** добавьте:
   ```
   https://fcnhqohofvyvunjuqwje.supabase.co/auth/v1/callback
   ```
3. Скопируйте **Client ID** и **Client Secret** в **Supabase → Authentication → Providers → Discord** и включите провайдер.

---

## Шаг 4. Деплой бесплатной Edge Function (`social-auth`)

Она обслуживает **Telegram-бота, Яндекс ID и VK ID** без отдельного VPS.

### Вариант A: Через браузер (без CLI)
1. **Supabase → Edge Functions → Deploy a new function → Via Editor**.
2. Назовите функцию **`social-auth`**.
3. Вставьте содержимое файла [`supabase/functions/social-auth/index.ts`](./functions/social-auth/index.ts) и нажмите **Deploy**.
4. В настройках функции (**Details**) отключите **Verify JWT with legacy secret** (`--no-verify-jwt`), чтобы Telegram и callback-редиректы Яндекса/VK могли обращаться к ней.

### Вариант B: Через Supabase CLI
```powershell
supabase functions deploy social-auth --no-verify-jwt --project-ref fcnhqohofvyvunjuqwje
```

Базовый URL функции:
```
https://fcnhqohofvyvunjuqwje.supabase.co/functions/v1/social-auth
```

---

## Шаг 5. Секреты Edge Function

Откройте **Supabase → Edge Functions → Secrets** и добавьте нужные ключи (какие не заданы — просто покажут подсказку при нажатии кнопки):

| Имя секрета | Откуда взять |
|---|---|
| `TELEGRAM_BOT_TOKEN` | [@BotFather](https://t.me/BotFather) → `/newbot` |
| `TELEGRAM_BOT_USERNAME` | Юзернейм бота **без `@`** (например, `SoundlexAuthBot`) |
| `TELEGRAM_WEBHOOK_SECRET` | Любая случайная строка (например, `slx_92a8f4c1...`), для защиты вебхука |
| `YANDEX_CLIENT_ID` | [Яндекс OAuth](https://oauth.yandex.ru/) → создание приложения |
| `YANDEX_CLIENT_SECRET` | Там же |
| `VK_CLIENT_ID` | [VK ID для разработчиков](https://id.vk.com/about/business/go) → ID приложения |
| `VK_CLIENT_SECRET` | Необязательно (при VK ID с PKCE можно оставить пустым) |

> `SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` подставляются в Edge Function **автоматически** самим Supabase.

### Callback URL для Яндекс ID и VK ID
- **Яндекс OAuth** (доступ: `login:info`, `login:avatar`):
  ```
  https://fcnhqohofvyvunjuqwje.supabase.co/functions/v1/social-auth/yandex/callback
  ```
- **VK ID** (доверенный Redirect URL):
  ```
  https://fcnhqohofvyvunjuqwje.supabase.co/functions/v1/social-auth/vk/callback
  ```

---

## Шаг 6. Привязать Telegram-бота к вебхуку (1 команда)

Выполните в PowerShell (подставив свой токен и `TELEGRAM_WEBHOOK_SECRET`):

```powershell
$token = "ВАШ_ТОКЕН_БОТА"
$secret = "ВАШ_TELEGRAM_WEBHOOK_SECRET"
$webhook = "https://fcnhqohofvyvunjuqwje.supabase.co/functions/v1/social-auth/telegram/webhook"
Invoke-RestMethod -Uri "https://api.telegram.org/bot$token/setWebhook" -Method Post -ContentType "application/json" -Body (@{ url = $webhook; secret_token = $secret } | ConvertTo-Json)
```

Ожидаемый ответ: `ok: True, description: "Webhook was set"`.  
После этого бот работает 24/7 бесплатно на серверах Supabase — хостинг не нужен.
