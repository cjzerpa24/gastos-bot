# Gastos Bot

Bot de Telegram para registrar egresos en USD/VES con conversión por tasa, resúmenes mensuales
y una Mini App. Corre en Cloudflare Workers (plan gratis) + D1.

- Especificación, fases y decisiones: [`docs/PLAN.md`](docs/PLAN.md)
- Guía para Claude Code: [`CLAUDE.md`](CLAUDE.md)

## Requisitos

- Node 22.12+ y npm (lo exige Wrangler 4; con nvm: `nvm install` usa `.nvmrc`)
- Cuenta de Cloudflare y un bot creado con @BotFather

## Desarrollo local

```bash
npm install
cp .dev.vars.example .dev.vars   # y completa los valores (nunca lo subas a git)
npm run db:migrate:local
npm run dev                      # http://localhost:8787/health -> ok
```

Check completo antes de cada commit:

```bash
npm run typecheck && npm run lint && npm test
```

Los tests corren dentro del runtime de Workers (`@cloudflare/vitest-plugin`) con D1 real en local
y nunca llaman a la API de Telegram (las llamadas se interceptan con un transformer de grammY).

## Despliegue (primera vez)

1. Crea la base de datos y pega el `database_id` en `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create gastos
   ```
2. Carga los secretos (te pide cada valor):
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put WEBHOOK_SECRET      # openssl rand -hex 32
   npx wrangler secret put REGISTRATION_CODE   # código de invitación
   ```
3. Migra y despliega:
   ```bash
   npm run db:migrate:remote
   npm run deploy
   ```
4. Registra el webhook, los comandos y el botón de la Mini App (usa `PUBLIC_URL` de `.dev.vars`):
   ```bash
   npm run webhook:set
   ```

Después, cada push a `main` corre los checks, las migraciones remotas y el deploy
(`.github/workflows/deploy.yml`). Necesita los secretos de GitHub `CLOUDFLARE_API_TOKEN`
(permisos: Workers Scripts Edit, D1 Edit, Account Settings Read) y `CLOUDFLARE_ACCOUNT_ID`.

## Uso rápido

```
/registro                       crear cuenta (código de invitación + email/teléfono + clave)
/login                          iniciar sesión
/g 25 usd almuerzo #comida @efectivo
/g 12.000 bs mercado #mercado @pm t=305,5 d=ayer // nota
25 usd taxi                     sin # o @: el bot pregunta con botones
/tasa 305,50                    guardar la tasa de hoy
/resumen [AAAA-MM | MM | anterior]
/ultimos · /borrar 42 · /estado 42 pendiente · /exportar · /recordatorio off · /app
/categorias · /metodos          ver la lista; agregar Mascotas · ocultar Viajes · mostrar · borrar
```

## Web (dashboard)

`https://<tu-worker>.workers.dev/web/` — entra con la misma cuenta del bot (email o teléfono + clave).

- **Dashboard:** totales, gastos por categoría y por método de pago (donas) y por día o por mes (barras),
  para el mes en curso, el anterior, los últimos 30 días, el año o un rango a medida.
- **Gastos:** formulario para registrar y lista con filtros por fechas, categoría, método, estado y
  monto en USD; paginada y exportable a CSV con los mismos filtros.

La sesión web es independiente de la del bot (cookie `HttpOnly`, `Secure`, `SameSite=Strict`) y se
cierra con "Salir" o al cambiar la clave. 5 intentos fallidos bloquean 15 minutos.

## Clave olvidada (reset manual por el admin) ⚠️

No hay recuperación por email en el MVP. El admin ejecuta:

```bash
npx tsx scripts/reset-password.ts usuario@correo.com --remote   # o +584121234567
```

El script pide la clave nueva sin mostrarla, la valida con las mismas reglas del bot, guarda el
hash PBKDF2, revoca las sesiones del usuario y no imprime la clave. Usa `--local` para probarlo
contra la base local.

## Cron (UTC)

| Expresión    | Hora Caracas | Tarea                                                     |
| ------------ | ------------ | --------------------------------------------------------- |
| `0 12 1 * *` | 08:00 día 1  | Resumen del mes anterior a usuarios con sesión            |
| `0 13 * * *` | 09:00        | Limpieza + recordatorio "¿Tasa de hoy?" (`/recordatorio`) |
