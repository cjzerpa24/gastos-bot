# PLAN — Gastos Bot

## Estado

- Fase actual: **1–2** (código de las fases 0–5 terminado; esperan tareas 👤 y ⚠️)
- Última actualización: 2026-12-02
- Resumen: el código de las fases 0 a 5 está hecho y probado (300 tests, cobertura de `domain/`
  ≥ 99 % en líneas y de `app/auth/` al 100 %). Ninguna fase se cerró formalmente porque quedan:
  2.12 (prueba manual 👤, falta probar con otra cuenta) y 4.5 (secretos de GitHub 👤).
  Desplegado en https://gastos-bot.cjzerpa24.workers.dev (@gastos_usd_ves_bot). La fase 6 es
  opcional y no se empezó.

## Decisiones

- 2026-12-02 — Cloudflare Workers + D1 (plan gratis) en lugar de Laravel en Render: el plan gratis de Render duerme el servicio y despertarlo tarda ~1 min.
- 2026-12-02 — Registro con email o teléfono + clave alfanumérica. Sesión obligatoria para todo lo que no sea registro/login.
- 2026-12-02 — Registro por invitación (`REGISTRATION_CODE`) por defecto, para que desconocidos no consuman la cuota gratis.
- 2026-12-02 — Exportación en CSV (XLSX es demasiado pesado para 10 ms de CPU).
- 2026-12-02 — Tests con `@cloudflare/vitest-plugin` (nuevo nombre oficial de `@cloudflare/vitest-pool-workers`, que quedó deprecado) + Vitest 4. Misma integración, solo cambia el paquete.
- 2026-12-02 — `npm install` usa `legacy-peer-deps` (`.npmrc`) por un bug de npm 10 al resolver los peers opcionales de Vite. TypeScript fijado en 6.0 (typescript-eslint aún no soporta 7).
- 2026-12-02 — `/registro` verifica primero si el `telegram_user_id` ya tiene cuenta y después pide el código (el PLAN lo pide al revés); así no se gastan intentos de código. Las fallas del código de invitación comparten el bloqueo por `tg:<id>` con `/login`.
- 2026-12-02 — "La clave no puede contener el identificador": como la clave es alfanumérica y el email lleva `@`, se compara contra fragmentos alfanuméricos (email sin símbolos, parte local del email, dígitos del teléfono en formato internacional y nacional) de 4+ caracteres.
- 2026-12-02 — Bloqueo: 5 fallos dentro de 15 min bloquean 15 min desde el 5.º fallo; un login exitoso reinicia el conteo.
- 2026-12-02 — `d=dd/mm` sin año usa el año actual, o el anterior si esa fecha aún no llega. Igual para `/resumen MM`.
- 2026-12-02 — Solo chats privados (en grupos el bot responde que no funciona ahí), para que nunca se escriban claves en un grupo.
- 2026-12-02 — La URL de la Mini App para `/app` se toma del origen del request del webhook (sin variable nueva). `webhook:set` también configura `setChatMenuButton` con `PUBLIC_URL`.
- 2026-12-02 — `/api/catalog` incluye la tasa sugerida (`rate`) para el formulario de la Mini App.
- 2026-12-02 — El CSV neutraliza celdas que empiezan con `= + - @` (inyección de fórmulas) anteponiendo `'`.
- 2026-12-02 — 0.3 hecha: D1 `gastos` creada en Cloudflare (región ENAM); `wrangler.jsonc` usa su `database_id` real (los tests siguen usando D1 local).
- 2026-12-02 — Node mínimo 22.12 (no 20): Wrangler 4 se niega a correr en Node 20. Se actualizaron `engines`, README y CLAUDE.md, y se agregó `.nvmrc`. CI ya usaba Node 22.
- 2026-12-02 — Primer deploy en https://gastos-bot.cjzerpa24.workers.dev (lo corrió el humano desde su máquina; migraciones remotas aplicadas). `workers_dev: true` explícito y `preview_urls: false` (no se usan URLs de preview). `webhook:set` hecho (bot @gastos_usd_ves_bot); 2.11 cerrada.
- 2026-12-02 — 1.9: el login usa 37 ms de CPU con 100000 iteraciones (pasa hoy; el plan gratis tolera picos ocasionales). El humano decidió mantener 100000 y vigilar. Si aparecen errores `exceededCpu` en `wrangler tail` o en las métricas, bajar `PBKDF2_ITERATIONS` (~20000) y agregar re-hash al hacer login, o pasar a Workers Paid.
- 2026-12-02 — `/tasa` con valor completa los gastos de esa misma fecha que se guardaron sin tasa (USD sin `amount_ves_cents`). Los que ya tienen tasa no se tocan, y cambiar la tasa después no reescribe los ya completados. Pedido por el humano tras registrar un gasto con `d=ayer` sin tasa de ese día.
- 2026-12-02 — Listas propias (pedido del humano): la lista base sigue idéntica a la plantilla Excel para todos, pero cada usuario puede agregar categorías/métodos propios, ocultar los base que no usa y borrar los propios; los base no se renombran ni se borran (así los gastos viejos y el Excel siguen coherentes). Se gestiona por comandos (`/categorias`, `/metodos`), sin pantalla nueva en la Mini App. Contradice "Catálogos idénticos a la plantilla Excel" de CLAUDE.md solo para los ítems agregados por cada usuario.
- 2026-12-02 — Número de gasto por usuario (pedido del humano): el `#n` que ve cada usuario es `expenses.user_seq` (1, 2, 3… por usuario), no el `id` global, que ya no se muestra. `users.expense_seq` guarda el último número entregado; se asigna en una transacción (batch de D1) y nunca se reutiliza tras borrar, para que un `#n` viejo no apunte a otro gasto. La migración `0004` numera los gastos existentes por orden de creación (backfill de una sola vez dentro de la migración).
- 2026-12-02 — Web con login y dashboard (pedido del humano): en el mismo repo y el mismo Worker (misma URL, cookie de sesión sin CORS, código compartido, un solo deploy), en JS vanilla + Chart.js (sin build). Ver Fase 7. El filtro de "monto pagado" es rango de monto en USD + estado.
- 2026-12-02 — Chart.js se sirve desde el propio Worker (`public/web/vendor/chart-4.4.1.umd.js`, copiado del paquete oficial de npm, licencia MIT al lado) en vez de cdnjs: sin scripts de terceros, la CSP de `/web` queda en `script-src 'self'` y no hace falta SRI. No es una dependencia de npm (no entra al bundle del Worker). Cabeceras de seguridad en `public/_headers`.
- 2026-12-03 — La raíz `/` redirige a `/web/` (`public/_redirects`) y la Mini App pasa a `/miniapp/` (botón de `/app` y botón de menú actualizados; hay que volver a correr `webhook:set`). Logo del bot como `logo.svg` (favicon y cabecera de la web).
- 2026-12-03 — Recuperar la clave por Telegram (pedido del humano). Cambia la regla 2 de seguridad de CLAUDE.md: `/recuperar` se suma a los comandos que funcionan sin sesión. Como cada cuenta está atada al Telegram que la registró, tener ese Telegram es la prueba de identidad: `/recuperar` pide la clave nueva dos veces (borra los mensajes y guarda solo el hash pendiente, igual que `/clave`), no pide la anterior, levanta los bloqueos por intentos fallidos, cierra todas las sesiones (bot y web) y deja la sesión iniciada en el bot. Consecuencia aceptada: quien tenga el Telegram desbloqueado del dueño puede cambiar la clave (ya podía usar su sesión del bot).
- 2026-12-03 — "¿Olvidaste tu clave?" en la web: `POST /api/web/forgot` responde siempre lo mismo (exista o no la cuenta) y el bot manda al chat de Telegram vinculado un botón con un enlace de un solo uso (`/web/#reset=<token>`, 32 bytes aleatorios, en la base solo su SHA-256, vence en 15 min, migración `0006`). El token va en el `#` para que no quede en logs ni en `Referer`, y la página lo borra de la barra de direcciones. Límite: 5 pedidos cada 15 min por IP y por identificador (claves `reset:*` en `auth_attempts`). Pedir un enlace nuevo, o cambiar la clave por cualquier vía, anula los anteriores. Aviso por Telegram cuando la clave cambia desde la web. Nota: el registro del bot ya revela si un email existe ("ya está registrado"), así que la respuesta uniforme es defensa en profundidad, no una garantía.
- 2026-12-03 — Pestaña "Cuenta" en la web: cambiar la clave (pide la actual; cierra las demás sesiones del bot y la web, y renueva la cookie de este navegador) y "Cerrar todas las sesiones" (bot y web, incluida esta).
