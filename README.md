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
   npx wrangler secret put MONTOSVE_API_KEY    # opcional: tasas BCV/USDT automáticas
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

El bot muestra un menú de botones fijo (➕ Nuevo gasto, 💱 Tasas, 📊 Resumen, 🧾 Últimos, 📤 Exportar, ⚙️ Más).
Al tocar una acción pide los datos paso a paso; los comandos siguen funcionando. `/menu` lo vuelve a mostrar.

```
/registro                       crear cuenta (código de invitación + email/teléfono + clave)
/login                          iniciar sesión
/recuperar                      olvidé mi clave (desde el Telegram de la cuenta)
/nombre María Pérez             tu nombre (saludo, /perfil y la web); «/nombre borrar» lo quita
/web                            abrir el dashboard web sin clave (enlace de un solo uso, 5 min)
/g 25 usd almuerzo comida efectivo
/g 12.000 bs mercado pm t=305,5 d=ayer // nota
42.50 usd fibex internet pm     sin /g; categoría y método por su nombre (#/@ opcionales)
25 usd taxi                     lo que falte, el bot lo pregunta con botones
/tasa 305,50                    guardar la tasa de hoy
/resumen [AAAA-MM | MM | anterior]
/ultimos · /borrar 42 · /estado 42 pendiente · /exportar · /recordatorio off · /app
/categorias · /metodos          ver la lista; agregar Mascotas · ocultar Viajes · mostrar · borrar
📷 foto de factura SENIAT       lee TOTAL (Bs.), comercio y FECHA; pregunta categoría y método
/presupuesto comida 300         presupuesto mensual en $; aviso al 80 % y al 100 % (comida 0 lo quita)
                                también en /resumen y en el dashboard web
/recurrente                     asistente paso a paso para un gasto recurrente
/recurrente 20 usd internet zelle mensual dia=5
/recurrente 300 usd renta vivienda zelle mensual dia=ultimo auto aviso=2
/recurrente variable bs corpoelec luz pm mensual dia=10 hasta=31/12/2027
/recurrentes                    lista: pagar, omitir, pausar, editar o borrar
```

## Web (dashboard)

<https://gastos.cztech.app/> (también `https://<tu-worker>.workers.dev/`; redirige a `/web/`) — entra con la misma cuenta del bot (email o
teléfono + clave). La Mini App de Telegram vive en `/miniapp/`.

- **Dashboard:** totales, gastos por categoría y por método de pago (donas) y por día o por mes (barras),
  para el mes en curso, el anterior, los últimos 30 días, el año o un rango a medida.
- **Gastos:** formulario para registrar y lista con filtros por fechas, categoría, método, estado y
  monto en USD; paginada y exportable a CSV con los mismos filtros.
- **Recurrentes:** plantillas (crear, editar, pausar, borrar), pagos pendientes y próximos 7 días;
  el resumen del mes suma lo pagado y lo que falta por pagar (proyección).
- **Cuenta:** cambiar la clave y cerrar todas las sesiones (bot y web).

La sesión web es independiente de la del bot (cookie `HttpOnly`, `Secure`, `SameSite=Strict`) y se
cierra con "Salir" o al cambiar la clave. 5 intentos fallidos bloquean 15 minutos.

## Clave olvidada

- **En el bot:** `/recuperar`. La cuenta está atada a tu Telegram, así que no pide la clave anterior:
  pide la nueva dos veces, cierra todas las sesiones y te deja con la sesión iniciada.
- **En la web:** "¿Olvidaste tu clave?" → email o teléfono → el bot te manda por Telegram un enlace
  de un solo uso (vence en 15 minutos) para elegir la clave nueva.

Si el usuario perdió el acceso a su Telegram, el admin puede resetearla a mano ⚠️:

```bash
npx tsx scripts/reset-password.ts usuario@correo.com --remote   # o +584121234567
```

El script pide la clave nueva sin mostrarla, la valida con las mismas reglas del bot, guarda el
hash PBKDF2, revoca las sesiones del usuario y no imprime la clave. Usa `--local` para probarlo
contra la base local.

## Tasas automáticas (BCV y USDT)

Con el secreto `MONTOSVE_API_KEY` ([MontosVE](https://montosve.com), plan gratis: 500 consultas al
mes; el bot usa unas 60), el bot guarda cada día la tasa BCV del dólar y del euro y el precio del
USDT en Binance P2P (compra).

- Si no cargaste `/tasa` para ese día, tus gastos usan la tasa BCV. Tu `/tasa` siempre gana, y
  `t=` gana sobre ambas.
- `/tasa` muestra las tasas del día (incluye cuántos dólares vale 1 euro); `/mercado [días]`, el
  historial.
- Si MontosVE falla, nada se rompe: se usa tu tasa como antes y el recordatorio vuelve a salir.

## Facturas por foto (Workers AI)

Envía al bot la foto de una factura fiscal (SENIAT). El Worker la descarga de Telegram, la pasa al
modelo de visión `@cf/meta/llama-4-scout-17b-16e-instruct` de Workers AI (binding `AI`, plan gratis:
cuota diaria) para transcribir el texto, y `src/domain/receipt.ts` extrae:

- **comercio:** la primera línea útil debajo de `SENIAT` (será la descripción);
- **fecha:** el campo `FECHA` (si falta, hoy);
- **total:** `TOTAL` en Bs. (o `TOTAL A PAGAR` si hay IGTF).

La tasa es la vigente en la fecha de la factura (misma precedencia que `/g`). Luego pregunta
categoría y método con botones. No hace falta ningún secreto: basta el binding de `wrangler.jsonc`.
`npm run dev` usa Workers AI en remoto, así que pide `wrangler login`; los tests usan un OCR falso.

## Cron (UTC)

| Expresión     | Hora Caracas | Tarea                                                          |
| ------------- | ------------ | -------------------------------------------------------------- |
| `0 12 1 * *`  | 08:00 día 1  | Resumen del mes anterior a usuarios con sesión                 |
| `0 13 * * *`  | 09:00        | Tasas del mercado + recurrentes + recordatorio "¿Tasa de hoy?" |
| `30 21 * * *` | 17:30        | Tasas del mercado (después del BCV) + limpieza + reintentos    |
