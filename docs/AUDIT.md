# Auditoría — 2026-12-04

Revisión del código en `main` (commit `3238690`, PR #4) contra los supuestos del plan de riesgos.
Solo lectura: no se cambió código. Las tareas resultantes están en `docs/PLAN.md`, Fases 8 y 9.

## Resumen

| # | Supuesto | Resultado | Dónde |
|---|---|---|---|
| S1 | Tasas automáticas en una tabla global y las manuales aparte | ✅ Cierto | `market_rates` (0007) sin `user_id`; `rates` por usuario (0001) |
| S2 | Cada punto de entrada resuelve la tasa a su manera | ❌ Falso | Una sola `resolveRate` (`src/app/rates/resolve-rate.ts`), usada por `/g`, borrador, foto, Mini App, web y `suggestedRate` |
| S3 | `expenses` no guarda la fuente de la tasa | ✅ Cierto | `expenses` solo tiene `rate_milli` |
| S4 | El recordatorio de las 09:00 puede salir antes de descargar las tasas | ❌ Falso | `src/scheduled.ts:63`: descarga primero y después evalúa el recordatorio, en el mismo handler |
| S5 | Los cron no son idempotentes | ✅ Cierto | No hay registro de ejecuciones; el resumen mensual no deja marca de envío |
| S6 | Modelo de OCR fijo y sin respaldo | ⚠️ Parcial | Modelo fijo (`src/infra/workers-ai-ocr.ts:7`). Respaldo existe: cualquier error responde "regístrala con ➕ Nuevo gasto". No distingue cuota agotada ni 403 |
| S7 | Sesiones web sin endurecer | ❌ Falso | Cookie `__Host-gb_session; HttpOnly; Secure; SameSite=Strict` (`src/web/api.ts:40`); en D1 solo el SHA-256; CSRF con `Origin` + JSON obligatorio (`src/web/api.ts:272`); CSP estricta en `/web` (`public/_headers`) |
| S8 | Token de recuperación sin endurecer | ❌ Falso | 32 bytes, solo SHA-256 en D1, un solo uso, 15 min, va en el `#`, límites por IP e identificador (`src/app/auth/recover.ts`) |
| S9 | No hay respaldos de D1 | ✅ Cierto | `deploy.yml` aplica migraciones remotas sin exportar antes |
| S10 | CPU de PBKDF2 desconocido | ✅ Conocido | 37 ms en producción con 100000 iteraciones; riesgo aceptado y documentado (Decisiones 2026-12-02, 1.9) |

## Hallazgos nuevos

### H1 — Un tercero puede bloquear el login del bot desde la web (bug de seguridad, prioridad alta)

El login web registra los fallos con las claves `ip:<ip>` y `id:<email|teléfono>`
(`src/app/auth/web-session.ts:42`). El `/login` del bot consulta `tg:<id>` **y** `id:<email|teléfono>`
(`src/app/auth/login.ts:30`). Quien conozca tu email puede fallar 5 veces en la web y dejarte sin poder
iniciar sesión en el bot durante 15 minutos, y repetirlo indefinidamente.
Hoy la única salida es `/recuperar`, que obliga a cambiar la clave.

### H2 — Los cron chocan con el límite de 50 consultas D1 por invocación (riesgo de escala)

- **Resumen mensual** (`src/app/scheduled/jobs.ts:9`): 1 consulta + 3 por usuario (dos meses de gastos y
  presupuestos). Con **17 usuarios activos** se pasa de 50 y el job falla a mitad de camino, sin marca de
  cuáles ya recibieron el mensaje.
- **Recordatorio diario** (`jobs.ts:50`): unas 12 consultas fijas (tasas y limpieza) + 2 por usuario.
  Se rompe hacia los **19 usuarios**, y solo los días sin BCV vigente.
- Además, en el plan gratis cada cron tiene 10 ms de CPU.

Con el registro por invitación y pocos usuarios no pasa nada hoy, pero el fallo sería silencioso.

### H3 — El backfill solo corre con `/tasa` manual

`saveRate` (`src/app/rates/set-rate.ts:20`) completa los gastos sin tasa de ese día. La descarga automática
de MontosVE no lo hace. Si MontosVE falla más de 4 días seguidos (que es la ventana de `MARKET_LOOKBACK_DAYS`),
los gastos en USD de esos días quedan sin monto en Bs. aunque la tasa llegue después. Impacto bajo.

### H4 — Las tasas descargadas no pasan una revisión de sensatez

`parseMontosveRates` rechaza valores ≤ 0 o por encima de `MAX_RATE`, pero no compara contra el día anterior.
Un valor erróneo del proveedor (por ejemplo, ×10) se guardaría y se usaría en todos los gastos del día.

### H5 — OCR: se lee la foto más grande y los errores no se distinguen

- `pickReceiptImage` (`src/bot/flows/receipt.ts:37`) toma la foto más grande que pese menos de 1,5 MB.
  Más resolución ayuda a leer facturas largas, pero gasta más Neurons y más CPU en `toBase64`.
  No hay medición de cuántas Neurons gasta una factura.
- Cuota agotada, modelo restringido (403, error 5035) y fallos transitorios dan el mismo mensaje
  ("intenta de nuevo en un rato"), que confunde cuando la cuota no vuelve hasta las 00:00 UTC (20:00 en Caracas).
- No hay límite por usuario: una persona puede agotar la cuota diaria de todos.
- Una fecha de factura muy vieja (posible error de lectura del año) se acepta sin preguntar.
- **Bien resuelto:** el modelo solo transcribe y los campos los extrae un parser determinista
  (`src/domain/receipt.ts`), así que el texto de la factura no puede actuar como instrucción.
  El texto nunca se loguea.

### H6 — Sin aviso de nuevo inicio de sesión web

Hoy hay aviso cuando la clave cambia desde la web, pero no cuando alguien inicia sesión en la web
(con clave o con enlace del bot).

### H7 — La Mini App no tiene cabeceras de seguridad

`public/_headers` solo cubre `/web`. Riesgo bajo, porque la Mini App autentica cada llamada con `initData`.
Si se agrega una CSP, hay que permitir el script de `telegram.org` y que `web.telegram.org` la cargue en un iframe.

### H8 — No hay respaldos y las migraciones se aplican sin red de seguridad

Cada push a `main` corre `wrangler d1 migrations apply --remote`. D1 Time Travel cubre 7 días en el plan gratis,
pero no hay una copia fuera de Cloudflare ni un procedimiento de restauración probado.

### H9 — El PLAN está desactualizado en un punto

En §1, "Fuera de alcance" todavía lista "fotos de facturas", que ya están hechas (6.4).

## Lo que está bien y no hay que tocar

- Las capas se respetan: `domain/` puro, casos de uso con puertos, repos D1 separados.
- La tasa es consistente: siempre la misma precedencia y el euro BCV nunca se usa para convertir.
- Sesiones web, CSRF, CSP, tokens de un solo uso y recuperación están bien resueltos.
- El OCR corre con `waitUntil` después de responder el webhook.
- El CSV neutraliza la inyección de fórmulas.
- Hay 477 tests, de unidad y de integración con D1 local.

## Estado al 2026-12-04 (Fase 8)

| Hallazgo | Estado | Dónde |
|---|---|---|
| H1 Bloqueo cruzado web → bot | ✅ Resuelto | Claves `ip:` y `web:id:` en la web, tope de 20 fallos por hora e IP (`ipH:`), `/recuperar` limpia ambas (8.1) |
| H2 Límite de 50 consultas en los cron | ✅ Resuelto | Consultas en bloque y ≤ 40 envíos por trabajo, 44 por invocación; test con 60 usuarios ≤ 45 consultas (8.3) |
| S5 Cron no idempotentes | ✅ Resuelto | `job_runs` y despachador; reintento tras `error`; avisos al admin (8.2) |
| H3 Backfill solo con `/tasa` | ✅ Resuelto | Backfill tras cada descarga, ≤ 20 gastos, un solo `UPDATE` (8.4) |
| H4 Tasas sin revisión | ✅ Resuelto | `RATE_SUSPICIOUS_PCT` (25 %): se descarta y se avisa (8.5) |
| H5 / S6 OCR | ⚠️ Parcial | `OCR_MODEL`, errores de cuota y de modelo con su mensaje y aviso, límite diario por usuario, confirmación de fechas viejas (8.6.1–8.6.4). **Falta 8.6.5**: medir Neurons y CPU en producción antes de cambiar el tamaño de la foto |
| H6 Aviso de login web | ✅ Resuelto | Aviso por Telegram con «🚫 No fui yo» (8.8.1) |
| H7 Cabeceras de la Mini App | ⚠️ Pendiente de prueba | `public/_headers` con CSP, `nosniff` y `no-referrer` (8.8.2); falta la prueba manual en móvil, Desktop y Web |
| H8 / S9 Respaldos | ⚠️ Pendiente del humano | Workflows y RUNBOOK listos (8.7.2–8.7.4); faltan la clave `age` (8.7.1) y la prueba de restauración (8.7.5) |
| S3 Fuente de la tasa | ✅ Resuelto | `expenses.rate_source`, CSV, web y `/resumen` (8.9) |
| S10 CPU de PBKDF2 | ⏳ Por revisar | 8.11: mirar `exceededCpu` en las métricas del Worker |
| H9 PLAN desactualizado | ✅ Resuelto | PLAN actualizado con la auditoría |
