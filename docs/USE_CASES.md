# Gastos Bot — Available use cases

Expense tracking in USD/VES across three surfaces:

- **Telegram bot:** [@gastos_usd_ves_bot](https://t.me/gastos_usd_ves_bot)
- **Mini App:** inside Telegram, opened with `/app`
- **Web app:** <https://gastos.cztech.app>

Commands are in Spanish because the bot is.

---

## 1. Account and security

| Use case                                                                                                                                 | Bot                                                                              | Web                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Create an account:** invitation code, then email or phone (or share your phone with a button), optional full name, then password twice | `/registro` or 📝 Crear cuenta                                                   | "📝 Crear cuenta en Telegram" link opens the bot                                  |
| **Sign in**                                                                                                                              | `/login` or 🔑 Iniciar sesión                                                    | Login form                                                                        |
| **Open the web dashboard without the password** (one-time link, valid 5 minutes)                                                         | `/web`, ⚙️ Más → 🖥 Abrir el dashboard, or 🖥 Ver en el dashboard under 📊 Resumen | Opens signed in                                                                   |
| **Sign out**                                                                                                                             | `/logout`                                                                        | Salir                                                                             |
| **Sign out of the bot and every browser**                                                                                                | —                                                                                | Cuenta → Cerrar todas las sesiones                                                |
| **Change password** (closes your other sessions)                                                                                         | `/clave`                                                                         | Cuenta → Cambiar clave                                                            |
| **Forgot password**                                                                                                                      | `/recuperar` or 🆘 (works from your own Telegram, no old password needed)        | "¿Olvidaste tu clave?" sends a one-time link to your Telegram chat (valid 15 min) |
| **Profile:** see your masked email/phone, add the missing one                                                                            | `/perfil`                                                                        | —                                                                                 |
| **Full name:** set, change or remove                                                                                                     | `/nombre`                                                                        | Cuenta → Tu nombre                                                                |

**Built-in protections:**

- Every action except the account commands above requires a session.
- The bot deletes any message that contains a password.
- 5 failed attempts lock that Telegram user or that email/phone for 15 minutes. Bot and web
  failures are counted separately, and the web also caps each IP at 20 failures per hour.
- Each user only ever sees their own data.
- Every web sign-in (password or bot link) sends you a Telegram message with the time and the
  browser. Its 🚫 No fui yo button signs out every browser right away (the bot stays signed in)
  and suggests changing your password.

---

## 2. Recording expenses

- **One-line command:** `/g 25 usd almuerzo comida efectivo`, or the same text without `/g`.
  The category and payment method are recognized by name. Optional extras:
  - `t=305,5` sets the exchange rate.
  - `d=ayer` or `d=03/12` sets the date.
  - `!pendiente` saves it as pending.
  - `// nota` adds a note.
- **Missing details are asked with buttons:** for example, `25 usd taxi` asks for the category and method.
- **Step by step:** ➕ Nuevo gasto asks for the amount, then the currency (buttons), then the description.
- **📷 Receipt photo:** send a photo of a SENIAT fiscal invoice. The bot reads the business name,
  the FECHA field and the TOTAL in Bs., converts it to USD with that day's rate, and asks for the
  category and method.
  - Up to 15 receipts per person per day. If the reader is out of its daily quota, the bot says
    when it comes back (8:00 p.m. Caracas time).
  - A receipt dated more than 90 days ago asks ✅ Es correcta / 📅 Usar hoy first, in case the
    year was misread.
- **Manage expenses:**
  - `/ultimos [n]` or 🧾 Últimos lists your latest expenses.
  - `/borrar <#>` deletes one.
  - `/estado <#> <estado>` changes its status: Pagado, Pendiente, Parcial or Anulado.
    Anulado never counts in totals.
- **Mini App** (`/app`) and **web:** add expenses with a form that shows the conversion live.

---

## 3. Exchange rates

- **Your own rate:**
  - `/tasa 305,50` saves today's rate.
  - `/tasa 305,50 d=03/12/2026` saves it for a specific day.
  - 💱 Tasas → ✏️ Cargar una tasa does the same with Hoy / Ayer / 📅 Otra fecha buttons.
- **Automatic rates:** BCV dollar, BCV euro and USDT (Binance P2P) are fetched every day at
  09:00 and 17:30, Caracas time.
- **Rate history:** `/tasa` shows today's rates and `/mercado [días]` or 📈 Por día shows them by day.
- **Backfill:** saving a rate for a day fills in that day's expenses that were saved without one.
  The automatic download does the same for the last few days.
- **Rate source:** each expense remembers where its rate came from (BCV, your own rate of that
  day or an earlier day, or the one you typed with `t=`). It shows in the CSV ("Fuente tasa"),
  on hover in the web table, and in `/resumen` when a month mixes BCV and your own rates.
- **Sanity check:** a downloaded rate that moves more than 25 % from the previous one is not
  saved; load the real one with `/tasa` if it was correct.
- **Reminder:** `/recordatorio on|off` sends a daily 09:00 reminder, skipped when a BCV rate is
  already available.

---

## 4. Summaries, budgets and exports

- **Monthly summary:**
  - `/resumen [AAAA-MM | MM | anterior]` or 📊 Resumen (with a ◀️ Mes anterior button) shows
    totals by category, method and status, plus your budgets.
  - The bot also sends one automatically on the 1st of each month.
- **Budgets per category, in USD:**
  - Set or change them with `/presupuesto comida 300` or ⚙️ Más → 🎯 Presupuestos.
  - The bot warns you when you reach 80 % and 100 % of a budget.
- **CSV export:** `/exportar [AAAA-MM]` sends the CSV file in the chat. The web exports with
  whatever filters you choose.
- **Your own lists:** `/categorias` and `/metodos` let you add your own categories and payment
  methods, or hide the default ones.

---

## 5. Recurring expenses

Rent, internet, subscriptions, gym… anything you pay on a schedule.

- **Create one:**
  - Step by step: `/recurrente` (or ⚙️ Más → 🔁 Recurrentes → ➕ Nuevo) asks the amount (or
    "variable"), description, category, method, frequency, day, mode and an optional reminder.
  - In one line: `/recurrente 20 usd internet zelle mensual dia=5`. Extra tokens:
    `quincenal dias=15,ultimo`, `semanal dia=lunes`, `anual fecha=15/03`, `dia=ultimo`,
    `auto`, `aviso=2` (notify 0–7 days before), `desde=01/01`, `hasta=31/12/2027`, and
    `variable` instead of the amount.
  - Up to 50 active recurring expenses per user.
- **Frequencies:** monthly (day 1–31 or último; day 31 falls on the last day of shorter months),
  semimonthly (two days), weekly (a weekday) and yearly (day and month; 29/02 falls on 28/02 in
  non-leap years).
- **Two modes:**
  - **Confirm (default):** on the due day the bot sends ✅ Pagado · ✏️ Otro monto ·
    📅 Otra fecha · ⏭️ Omitir. Variable amounts always ask the amount (✏️ Indicar monto).
  - **Auto:** the expense is registered by itself with the day's rate, and the bot tells you.
- **Pay late or early:** `/recurrentes` lists your templates and the pending payments; you can
  pay, skip, pause/resume, edit or delete. Pausing drops the future payments; today's stays.
- **In summaries:** `/resumen`, the Mini App and the web show "🔁 Recurrentes del mes" (paid,
  pending, skipped) and, for the current month, spent + still to pay = projected. Variable and
  Bs. amounts are estimated (last payment, today's rate).
- **Mini App:** a "Pagos" tab with what is due and the next 7 days; pay with one tap.
- **Web:** a dashboard card and a "Recurrentes" section to create, edit, pause, delete, pay or
  skip.
- **CSV:** a "Recurrente" column says which template an expense came from.

---

## 6. Web dashboard

- **Dashboard tab:**
  - Range buttons: this month, last month, last 30 days, this year, or your own dates.
  - Total cards: USD, Bs., number of expenses, and pending/partial.
  - A budgets card with progress bars, where you can set, change or remove budgets.
  - A recurring card: pending and upcoming payments, and the month's projection.
  - Charts by category, by payment method, and by day or month.
- **Gastos tab:**
  - A new-expense form.
  - Filters by date, category, method, status and amount.
  - A paginated table and CSV export.
- **Cuenta tab:** your name, change password, sign out of all sessions.
- **Preferences:** 🌙/☀️ light or dark mode, and ES (Venezuela) / EN (US) language, both
  remembered per browser.

---

## 7. Navigation and help

- **Menu:** a fixed button menu (➕ Nuevo gasto, 💱 Tasas, 📊 Resumen, 🧾 Últimos, 📤 Exportar,
  ⚙️ Más). `/menu` shows it again.
- **Help:** `/ayuda`.
- **Cancel:** `/cancelar` stops any step-by-step process in progress.

---

## 8. Behind the scenes

- **Automatic deploys:** every merge into `main` runs the checks, applies database migrations
  and deploys.
- **Scheduled jobs:** daily rate fetch, backfill, recurring payments (generate, auto-register,
  notify), reminder and cleanup; monthly summary. Each job
  runs once per day (or month), retries after an error and never sends a message twice.
  Optional admin alerts by Telegram (`ADMIN_TELEGRAM_ID`).
- **Backups:** encrypted weekly database backup, plus one before each deploy with new
  migrations. See `docs/RUNBOOK.md`.

---

## Pending

- Nothing planned after Phase 9 yet.
