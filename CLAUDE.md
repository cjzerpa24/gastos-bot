# Gastos Bot — Guía para Claude Code

Bot de Telegram para registrar egresos en USD/VES y obtener resúmenes mensuales.
Usuarios con registro (email o teléfono + clave alfanumérica) y sesión obligatoria.
Corre en Cloudflare Workers (plan gratis) con D1.

**Fuente de verdad:** `docs/PLAN.md` (especificación, fases, tareas y criterios de aceptación).
Si algo de esta guía choca con el PLAN, gana el PLAN; anota la contradicción en "Decisiones".

---

## Stack (no cambiar sin preguntar)

- TypeScript `strict: true`, módulos ES. Node 22.12+ solo para tooling (mínimo de Wrangler 4).
- Cloudflare Workers + D1 (binding `DB`) + Cron Triggers + Static Assets (Mini App, Fase 5).
- Workers AI (binding `AI`) solo para leer fotos de facturas (Fase 6.4, ver Decisiones del PLAN).
- grammY: `webhookCallback(bot, "cloudflare-mod", { secretToken })`.
  - Una instancia de `Bot` por isolate (cache a nivel de módulo) y `await bot.init()` perezoso,
    para no llamar `getMe` en cada request.
- Tests: Vitest + `@cloudflare/vitest-pool-workers` (D1 real en local).
- ESLint (typescript-eslint) + Prettier.
- SQL plano con prepared statements (`env.DB.prepare(sql).bind(...)`). **Sin ORM.**
- Criptografía: **solo Web Crypto** (`crypto.subtle`). Nada de `bcrypt`/`argon2` en npm (no corren en Workers).
- Prohibido: APIs de Node no soportadas en Workers (`fs`, `express`, etc.), librerías pesadas
  sin justificar (presupuesto de CPU: 10 ms por request en plan gratis). Exportar en CSV, no XLSX.

## Comandos

```bash
npm run dev               # wrangler dev
npm run typecheck         # tsc --noEmit
npm run lint              # eslint .
npm test                  # vitest run
npm run db:migrate:local  # wrangler d1 migrations apply gastos --local
npm run db:migrate:remote # wrangler d1 migrations apply gastos --remote   (pedir confirmación)
npm run deploy            # wrangler deploy                                 (pedir confirmación)
npm run webhook:set       # tsx --env-file=.dev.vars scripts/set-webhook.ts (pedir confirmación)
```

Check completo antes de cerrar cualquier tarea:
`npm run typecheck && npm run lint && npm test`

## Arquitectura

```
src/
  index.ts            # export default { fetch, scheduled }
                      #   POST /webhook -> bot | /api/* -> Mini App API | /health | resto -> assets
  env.ts              # interface Env (bindings, vars, secrets)
  domain/             # PURO: sin I/O, sin grammY, sin D1. 100% testeable.
    money.ts          # céntimos, conversión USD<->VES, formato
    parse-amount.ts
    parse-expense.ts  # gramática de /g
    catalog.ts        # categorías, métodos, estados, alias
    credentials.ts    # validar email, teléfono (E.164), reglas de clave
    dates.ts          # "hoy" y rangos de mes en America/Caracas
    summary.ts        # agregaciones a partir de filas
  app/                # casos de uso; reciben repositorios por parámetro (interfaces)
    auth/             # register.ts, login.ts, logout.ts, change-password.ts, session.ts
    expenses/         # register-expense.ts, monthly-summary.ts, export-csv.ts, ...
    rates/            # set-rate.ts, resolve-rate.ts
  infra/
    crypto/password.ts  # PBKDF2 con Web Crypto
    d1/                 # repos: users, sessions, conversations, expenses, rates, drafts
  bot/
    bot.ts            # setup grammY, middlewares (auth, errores), registro de comandos
    middleware/require-session.ts
    flows/            # flujos de varios pasos (registro, login, cambio de clave)
    commands/         # un archivo por comando
    keyboards.ts
    format.ts         # mensajes en español
  miniapp/            # Fase 5: init-data.ts, api.ts
public/               # Fase 5: Mini App (HTML/CSS/JS vanilla)
migrations/           # NNNN_descripcion.sql (nunca editar una migración ya aplicada en remoto)
scripts/set-webhook.ts
test/unit/  test/integration/
```

Regla de capas: `domain` no importa nada de `app`, `infra`, `bot`. `app` depende de interfaces,
no de D1 directamente. `bot` solo traduce Telegram <-> casos de uso.

## Reglas de dominio (críticas)

- **Dinero en enteros.** `*_cents` para montos; `rate_milli` = VES por 1 USD × 1000.
  - `usd_cents = round(ves_cents * 1000 / rate_milli)`
  - `ves_cents = round(usd_cents * rate_milli / 1000)`
  - Nunca guardar floats. Los floats solo aparecen al parsear texto y se convierten de inmediato.
- **Zona horaria:** `America/Caracas` (UTC-4, sin horario de verano). "Hoy", "mes" y "ayer" siempre
  en esa zona. Los cron de Cloudflare corren en UTC.
- **Multiusuario:** toda consulta de datos filtra por `user_id`. Ningún caso de uso recibe datos
  sin `user_id`. Hay tests que lo verifican (usuario A no ve datos de B).
- Catálogos idénticos a la plantilla Excel del usuario (ver PLAN §4).
- Estado `Anulado` nunca suma en resúmenes.
- Mensajes al usuario: **español**. Código, identificadores, commits: **inglés**.
- Formato en mensajes: USD `$1,234.56` · VES `Bs. 1.234,56` · fechas `dd/mm/aaaa`.

## Seguridad (no negociable)

1. **Webhook:** `secretToken` de grammY. Si el header `X-Telegram-Bot-Api-Secret-Token` no coincide,
   devuelve 401 y no procesa nada.
2. **Sesión obligatoria:** el middleware `require-session` deja pasar sin sesión solo
   `/start`, `/ayuda`, `/registro`, `/login`, `/recuperar`, `/cancelar` y los pasos de esos flujos.
   Cualquier otro update de un usuario sin sesión activa → "Inicia sesión con /login".
3. **Claves:**
   - PBKDF2-HMAC-SHA256 vía `crypto.subtle`, salt aleatorio de 16 bytes, hash de 32 bytes.
     Guardar `hash`, `salt` e `iterations` por usuario (permite subir iteraciones después).
     Iteraciones en `env.PBKDF2_ITERATIONS` (Workers no acepta más de 100000).
   - Comparación en tiempo constante.
   - El bot **borra el mensaje del usuario que contiene la clave** (`deleteMessage`) apenas lo lee,
     y nunca la repite, la loguea ni la guarda en `conversations`.
4. **Fuerza bruta:** 5 intentos fallidos → bloqueo de 15 min por usuario de Telegram y por identificador.
5. **Registro:** con `REGISTRATION_MODE=invite` (por defecto) exige `REGISTRATION_CODE`. Con `open`, no.
6. **Secretos:** solo `wrangler secret put` (lo hace el humano) y `.dev.vars` (en `.gitignore`).
   Nunca leer, imprimir ni commitear `.dev.vars`. Crea y mantén `.dev.vars.example` sin valores reales.
7. **Logs:** nunca loguear tokens, claves, el texto de mensajes de los flujos de auth ni updates completos.
   Loguea `update_id`, tipo de comando, `user_id` interno y errores.
8. **Mini App (Fase 5):** validar la firma HMAC de `initData` y `auth_date` < 24 h, y además exigir
   sesión activa del `telegram_user_id`.

## Reglas de operación

1. Todo trabajo de cron es **idempotente** y queda registrado en `job_runs`: correrlo dos veces
   no duplica envíos ni datos.
2. Ninguna invocación (request o cron) puede depender de una consulta o un `fetch` **por usuario sin
   cota**: se agrega por SQL, se procesa por lotes y se respetan **50 consultas D1 y 50 subrequests**
   por invocación (y 10 ms de CPU en el plan gratis).
3. Las fechas de recurrencia se calculan en `America/Caracas`, con tests de fin de mes y de años
   bisiestos.

## Flujo de trabajo

1. Lee `docs/PLAN.md`. Toma la primera tarea `[ ]` de la fase en curso.
2. **Tests primero** para todo lo de `domain/` y `app/`. Después, lo mínimo para que pasen.
3. Corre el check completo. Solo con todo en verde marca `[x]` en el PLAN.
4. Un commit por tarea, en Conventional Commits y en inglés (`feat(auth): add PBKDF2 password hashing`).
5. Al cerrar una fase: actualiza "Estado" en el PLAN, escribe 3–5 líneas de resumen y continúa con la siguiente.
6. **Detente y pregunta solo si:**
   - llegas a una tarea marcada 👤 (requiere al humano);
   - vas a desplegar, correr migraciones remotas o registrar el webhook (marcadas ⚠️);
   - la especificación es contradictoria o imposible;
   - quieres agregar una dependencia que no está en el Stack.
7. No cambies la especificación en silencio. Propón el cambio y regístralo en "Decisiones" del PLAN.

## Definition of Done (por tarea)

- typecheck, lint y test en verde. Cobertura de `domain/` y `app/auth/` ≥ 90 %.
- Sin `any` sin comentario que lo justifique. Sin `console.log` suelto (usa `src/log.ts`).
- Entradas inválidas → mensaje amable en español con un ejemplo correcto. Nunca stack traces al usuario.
- PLAN actualizado.

## No hacer

- No usar KV, Durable Objects ni Queues (no hacen falta).
- No llamar APIs externas de tasa de cambio antes de la Fase 6.
- No ejecutar `wrangler d1 execute --remote` con `DELETE`, `DROP` o `UPDATE` masivos.
- No desactivar tests ni bajar la cobertura para "pasar" una tarea.
