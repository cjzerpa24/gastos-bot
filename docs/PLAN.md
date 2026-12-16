# PLAN — Gastos Bot

## Estado

- Fase actual: **8** (quedan tareas del humano). Cerradas 0–7 y 9; la 6.1 quedó cancelada.
- Última actualización: 2026-12-16
- Fase 9 cerrada (2026-12-16): gastos recurrentes (mensual, quincenal, semanal, anual; modos
  `confirm` y `auto`; monto fijo o variable) en el bot (`/recurrente`, `/recurrentes`), la web, la
  Mini App, los resúmenes y el CSV, con el cron dentro del tope de 45 consultas D1. Desplegada el
  2026-12-14 (migración 0014); comandos registrados con `webhook:set` y prueba manual 9.2.13
  aprobada por el humano el 2026-12-16.
- Fase 8 (2026-12-14): mergeada y desplegada (migraciones 0011–0013); primer respaldo cifrado el
  2026-12-14 (8.7.1). Pendiente del humano: 8.6.5 (medir OCR), 8.7.5 (restaurar un respaldo),
  8.8.2 (probar la Mini App), 8.11.1 (métricas de CPU) y 8.12.2 (prueba manual).
- Resumen (hasta la Fase 7): todo el código está hecho, probado (477 tests) y desplegado en
  https://gastos-bot.cjzerpa24.workers.dev (@gastos_usd_ves_bot). Pruebas manuales 2.12 (bot,
  incluida otra cuenta de Telegram) y 7.5 (web y recuperación de clave) aprobadas por el humano el
  2026-12-03. Después del MVP se agregaron: menú de botones, tasas automáticas BCV/USDT (MontosVE),
  presupuestos con avisos y facturas por foto (Workers AI), tema claro/oscuro e idioma ES/EN en la
  web, y nombre completo en la cuenta. Secretos de GitHub cargados (4.5): desde ahora cada merge a
  `main` aplica las migraciones remotas y despliega solo. Pendiente: 6.1 (opcional).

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
- 2026-12-03 — Categoría y método sin `#`/`@` (pedido del humano; eligió "detectar palabras" frente a etiquetas `cat=`/`met=` o solo botones): ver §5. `#` y `@` siguen funcionando. Riesgo aceptado: una palabra de la descripción que sea alias (p. ej. "trabajo", "casa", "personal") se toma como categoría; la confirmación la muestra y se puede deshacer. Ayuda, ejemplos y `/categorias`/`/metodos` ya no muestran `#`/`@`.
- 2026-12-03 — Fase 6.2 adelantada (pedido del humano): tasas automáticas desde MontosVE (`GET https://api.montosve.com/v1/fx/rates?trade_type=buy`, header `X-API-Key`, secreto `MONTOSVE_API_KEY`). Se guarda por día la tasa BCV USD/VES y EUR/VES (con su fecha valor: lo que el BCV publica a las 17:00 vale para el día hábil siguiente) y el USDT/VES de Binance P2P, lado compra (precio promedio de MontosVE; día de Caracas de la muestra; gana la muestra más nueva). Tabla `market_rates` (migración `0007`) **sin `user_id`**: son datos públicos de referencia, compartidos; contradice "toda consulta filtra por `user_id`" de CLAUDE.md solo para esta tabla, que no tiene datos de usuarios. EUR→USD se calcula (tasa euro ÷ tasa dólar), no se guarda. Plan gratis de MontosVE: 500 consultas/mes y solo 3 días de historial, por eso el bot guarda su propio historial; 2 consultas/día (09:00 y 17:30 Caracas) ≈ 62/mes. Precedencia de la tasa de un gasto: `t=` > tasa propia del día > BCV vigente (hasta 4 días atrás, por fines de semana y feriados) > tasa propia de los 3 días anteriores. El recordatorio "¿Tasa de hoy?" no se manda si hay BCV vigente. Si MontosVE falla o no hay clave, el job lo registra y sigue (respaldo manual). Bybit P2P y el lado venta no se guardan (se pueden agregar).
- 2026-12-03 — Pestaña "Cuenta" en la web: cambiar la clave (pide la actual; cierra las demás sesiones del bot y la web, y renueva la cookie de este navegador) y "Cerrar todas las sesiones" (bot y web, incluida esta).
- 2026-12-03 — Menú de botones en el bot (pedido del humano): teclado fijo con ➕ Nuevo gasto, 💱 Tasas, 📊 Resumen, 🧾 Últimos, 📤 Exportar y ⚙️ Más (botones inline para el resto). Al tocar una acción el bot pide los datos paso a paso (flows `new_expense`: monto → moneda con botones → descripción, y `rate_input`). Un toque del menú cancela el flujo en curso. Sin sesión se muestra otro teclado (🔑 Iniciar sesión, 📝 Crear cuenta, 🆘 Olvidé mi clave): `require-session` deja pasar esas tres etiquetas porque equivalen a `/login`, `/registro` y `/recuperar` (amplía la regla 2 de seguridad solo con esos alias). Los comandos siguen funcionando igual.
- 2026-12-03 — Fase 6.3 adelantada (pedido del humano): presupuesto mensual por categoría, **solo en dólares** (todo gasto tiene su monto en USD; los gastos en Bs. cuentan con su equivalente). Tabla `budgets` (migración `0008`, PK `user_id`+nombre de la categoría). Cuenta lo gastado en el mes del gasto (no Anulado, incluye Pendiente/Parcial). El aviso es sin estado: sale cuando un gasto hace cruzar el 80 % o el 100 % (si cruza ambos, solo el de 100 %); por eso deshacer y volver a cargar puede repetirlo, y cambiar un gasto de Anulado a Pagado no avisa. En el bot llega como un mensaje aparte después de la confirmación; en la Mini App y la web, dentro del aviso de "registrado" (campo `budgetAlert` de la API).
- 2026-12-03 — Factura por foto (pedido del humano; eligió Workers AI frente a OCR.space y Google Vision). Se agrega el binding `AI` de Workers AI al Stack (no es dependencia npm; plan gratis con cuota diaria). Modelo `@cf/meta/llama-4-scout-17b-16e-instruct` (visión; no pide aceptar licencia), que solo **transcribe**: los campos los extrae `src/domain/receipt.ts` (testeable). Comercio = primera línea útil debajo de `SENIAT` (salta RIF y palabras clave); fecha = `FECHA` (si falta o es futura, hoy, y se avisa); total = `TOTAL A PAGAR` si existe (IGTF), si no el último `TOTAL` que no sea SUBTOTAL/IVA/EXENTO/BASE/IGTF. Tasa: la vigente en la fecha de la factura (`resolveRate`); si no hay, se pide `/tasa … d=fecha`. El resultado va al borrador `expense_draft` (botones de categoría y método, ❌ Cancelar). Imágenes de hasta 1,5 MB (foto o archivo JPG/PNG/WebP). El OCR corre con `ctx.waitUntil` después de responder el webhook (el Worker guarda el `waitUntil` por `update_id`), así Telegram no espera ni reintenta. Nunca se loguea el texto de la factura ni la URL de descarga (lleva el token). Los tests desactivan los bindings remotos (`remoteBindings: false`) y usan un OCR falso.
- 2026-12-03 — Tema e idioma en la web (pedido del humano): botón 🌙/☀️ (por defecto sigue el tema del sistema; al tocarlo se fija claro u oscuro) y selector ES/EN en el login y en la barra superior. Se guardan en `localStorage` de cada navegador (no en la cuenta) y los aplica `public/web/i18n.js`, cargado en `<head>` para que no parpadee (la CSP no permite scripts inline). **Solo la web**: el bot y la Mini App siguen en español, como pide CLAUDE.md ("Mensajes al usuario: español"); esto lo contradice solo para la web y solo si el usuario elige inglés. En inglés: fechas mm/dd/aaaa, `Bs. 1,234.56`, meses y estados (Pagado → Paid…) traducidos; los nombres de categorías y métodos son datos del usuario y no se traducen. Los errores de la API siguen en español y la página traduce los conocidos (los desconocidos se muestran tal cual); el aviso de presupuesto llega además estructurado (`budgetAlertInfo`) para armarlo en el idioma elegido.
- 2026-12-03 — Nombre completo en la cuenta (pedido del humano): columna opcional `users.full_name` (migración `0009`, `NULL` = sin nombre). Se pide al registrarse, después del email/teléfono (opcional, «⏭ Omitir»; agregado después a pedido del humano, ver §2.5), y se cambia con `/nombre` (o `/nombre María Pérez`; «borrar» lo quita) o en la web (Cuenta → Tu nombre; vacío lo quita). Reglas (`src/domain/full-name.ts`): se normaliza (NFC, espacios colapsados), 2–60 caracteres, solo letras de cualquier alfabeto con acentos, espacio, apóstrofo, guion y punto; sin números, símbolos ni emojis. Se usa en el saludo de `/login`, en `/perfil` y en la barra superior de la web (en lugar del email enmascarado). No sirve para iniciar sesión ni es único.
- 2026-12-03 — Dominio propio `gastos.cztech.app` (pedido del humano; compró `cztech.app` en Cloudflare). Se agrega como Custom Domain del Worker en `wrangler.jsonc` (`routes` con `custom_domain: true`): Cloudflare crea el DNS y el certificado al desplegar. `workers.dev` sigue activo para no cortar nada durante el cambio. El código no cambia: el botón de `/app`, los enlaces de recuperar clave y el chequeo CSRF de la web toman el dominio del request. Telegram usa `PUBLIC_URL` (en `.dev.vars`) al correr `webhook:set`, que hay que volver a correr con el dominio nuevo. La cookie de la web es por dominio: en el dominio nuevo hay que volver a entrar una vez.
- 2026-12-03 — Abrir el dashboard desde el bot sin escribir la clave (pedido del humano). El bot (`/web`, ⚙️ Más → 🖥 Abrir el dashboard, y 🖥 Ver en el dashboard bajo 📊 Resumen) manda un botón con `/web/#login=<token>`: 32 bytes aleatorios, en la base solo su SHA-256 (tabla `web_login_links`, migración `0010`, misma forma que `password_resets`), **un solo uso, 5 minutos**, y solo si el dueño sigue con sesión activa en el bot. El token va en el `#` (no llega a logs ni a `Referer`) y la página lo borra de la barra apenas lo lee; luego `POST /api/web/link-login` lo canjea por una sesión web normal (cookie `__Host-`), y si el navegador tenía otra sesión, la revoca. Un enlace nuevo anula los anteriores; cambiar la clave y "Cerrar todas las sesiones" también. 5 canjes fallidos por IP bloquean 15 min (clave `link:ip:*`, separada del login). Riesgo aceptado: quien vea el chat de Telegram desbloqueado en esos 5 minutos podría usar el enlace (ya podía usar la sesión del bot); el mensaje pide no reenviarlo.
- 2026-12-04 — Auditoría de riesgos (`docs/AUDIT.md`). Origina la Fase 8. La web, la recuperación de clave y la consistencia de la tasa ya estaban bien resueltas; los problemas reales son H1 (bloqueo cruzado web → bot), H2 (límite de 50 consultas por invocación en los cron), la falta de idempotencia y respaldos, y el OCR sin distinguir errores ni medir consumo.
- 2026-12-04 — 6.1 (verificar el email) **cancelada**: recuperar la clave por Telegram (`/recuperar` y el enlace de la web) cubre el caso.
- 2026-12-04 — **Ingresos fuera de alcance** por ahora (decisión del humano). No crear tablas ni comandos de ingresos.
- 2026-12-04 — Gastos recurrentes (pedido del humano): Fase 9. Modos `confirm` (por defecto) y `auto`; monto fijo o variable; frecuencias mensual, quincenal, semanal y anual. Cada pago crea un gasto normal con `registerExpense` (número `#n`, tasa, aviso de presupuesto).
- 2026-12-04 — La fuente de conversión sigue siendo BCV (precedencia actual de `resolveRate`). Una preferencia BCV/USDT por usuario queda como tarea opcional 8.10, pendiente de decisión del humano.
- 2026-12-04 — 8.10 descartada (decisión del humano): la conversión automática sigue siendo siempre BCV; no hay preferencia BCV/USDT por usuario.
- 2026-12-04 — Despachador de cron (8.2). Cada trabajo tiene su nombre fijo (`rates.am`, `rates.pm`, `monthly_reports`, `rate_reminder`, `cleanup`) y su `run_key` (fecha de Caracas; el mes para `monthly_reports`). Como los cron diarios cambian de fecha, "el siguiente cron lo reintenta" se cumple así: el de las 17:30 reintenta (`retryOnly`) la limpieza y los resúmenes de ese día que quedaron en `error`; el recordatorio no se reintenta (a las 17:30 ya no sirve). Un trabajo que no terminó (`done: false`, p. ej. quedan resúmenes por enviar) queda en `running` y el próximo cron lo continúa. `ADMIN_TELEGRAM_ID` es opcional: sin él no hay avisos.
- 2026-12-04 — Resumen mensual por lotes (8.3). La marca `monthly_report/YYYY-MM:<user_id>` se escribe **antes** de enviar, en una sola consulta para todo el lote (en lugar de una por envío, que gastaría 40 consultas). Así, una invocación que se corte a mitad nunca repite un resumen; a cambio, en ese caso raro algún usuario se queda sin él (preferible a duplicar). Los envíos de una invocación se comparten entre trabajos (`SENDS_PER_INVOCATION = 44`, dejando lugar a MontosVE y a los avisos): el día 2 con muchos usuarios, los resúmenes pendientes pueden dejar menos de 40 recordatorios.
- 2026-12-04 — Backfill tras la descarga (8.4): en lugar de `DB.batch` con 20 `UPDATE`, un solo `UPDATE … CASE id …` (4 valores por gasto, ≤ 100 parámetros), porque cada sentencia de un lote cuenta para el tope de 50 consultas. Lectura: los gastos sin tasa de los últimos `MARKET_LOOKBACK_DAYS` días (de todos los usuarios, los más viejos primero), las tasas propias de sus dueños y la BCV del período: 4 consultas en total. La precedencia es la de `resolveRate` (`pickRate`): tasa propia del día > BCV vigente > tasa propia de los 3 días previos.
- 2026-12-04 — OCR (8.6). El límite por usuario (`usage_counters`, migración `0012`) se descuenta **antes** de leer, así que una lectura fallida también cuenta (evita reintentos en bucle que gasten Neurons). Los errores de Workers AI se clasifican por el texto del error (`src/domain/ocr-error.ts`): cuota diaria (código 3036 o "neurons") y modelo restringido (403, 5035 o 5016); un límite por minuto no cuenta como cuota diaria. El aviso al admin usa la misma marca diaria de `job_runs` que el despachador (`alert:ocr_quota`, `alert:ocr_restricted`). La limpieza diaria borra contadores de más de 7 días.
- 2026-12-04 — Aviso de inicio de sesión web (8.8.1): se envía tras cada login web exitoso (con clave o con el enlace del bot), no tras un cambio de clave. El botón «🚫 No fui yo» (`wl:no`) se atiende **antes** del middleware de sesión: funciona aunque el dueño no tenga sesión en el bot, porque solo quita acceso (revoca las sesiones web y los enlaces al dashboard de la cuenta de ese Telegram; la sesión del bot se mantiene) y sugiere `/clave` o `/recuperar`. El navegador se describe a partir del `User-Agent` ("Chrome en Windows"); no se guarda ni se muestra la IP.
- 2026-12-04 — Fuente de la tasa (8.9, migración `0013`). `rate_source` ∈ {`explicit`, `exact`, `bcv`, `recent`}; un gasto sin tasa no guarda fuente. CSV: columna final "Fuente tasa" con "BCV", "Propia del día", "Propia de un día anterior", "Indicada al registrar", "Anterior" (gastos previos a la migración) o vacío (sin tasa). Web: la fuente aparece al pasar el cursor sobre el monto en USD de la tabla. `/resumen` y el resumen mensual muestran "💱 Tasas usadas: N BCV · M propias" solo si el mes mezcla ambas (las de `t=` cuentan como propias).

---
- 2026-12-04 — Fase 9, cron de recurrentes: un pago `auto` cuesta ~11 consultas D1, así que el trabajo `recurring` mide las consultas de la invocación (`infra/d1/query-counter.ts`, envuelve `env.DB` en `scheduled`) y paga solo los que caben en el tope de 45 (máx. 2 por corrida); lo demás sigue a las 17:30 y los días siguientes, con `spent_on` = fecha de vencimiento. A las 09:00 corre después de los resúmenes mensuales y antes del recordatorio de tasa (los vencimientos tienen prioridad en los envíos); a las 17:30 corre al final. La limpieza (`cleanup`) pasa a correr solo a las 17:30 para que la corrida de las 09:00 quepa en el presupuesto.
- 2026-12-04 — Fase 9, bot: `/recurrentes` muestra la lista con un botón por plantilla, y el detalle trae ⏸️/▶️ · ✏️ · 🗑️ (cuatro botones por plantilla superarían el límite de 100 botones de Telegram con 50 plantillas). ✏️ Editar envía la plantilla en su forma de una línea (`#alias @alias`) para copiarla, cambiarla y reenviarla. En la línea, sin `dia=` / `dias=` / `fecha=`, el día sale de la fecha de inicio (quincenal: 15 y último); `desde=15/01` sin año es la próxima fecha así (no la pasada, como en `d=`); `variable` en lugar del monto = monto variable; la palabra suelta `auto` siempre es el modo. Se agregó 📋 Por pagar (ocurrencias pendientes con sus botones) por si se pierde un aviso.
- 2026-12-04 — Fase 9, resumen (9.2.7): el total de "Recurrentes del mes" suma lo pagado (monto real del gasto; si se anuló, 0) más lo pendiente; lo omitido se cuenta pero no suma. "Pendiente" incluye las fechas que faltan en el mes aunque el cron aún no las haya generado. Los montos en Bs. por pagar se estiman con la tasa de hoy y llevan "≈", igual que los variables (último pago). La proyección solo se muestra en el mes en curso. El resumen automático del día 1 (mes cerrado) usa solo las ocurrencias guardadas, leídas en una consulta para todo el lote. En la web y la Mini App se muestra con 9.2.8 y 9.2.9 (la API ya devuelve `recurring` y `projection`).
- 2026-12-04 — Fase 9, web (9.2.8): la tarjeta del Dashboard muestra siempre el mes en curso (no sigue el rango elegido). "Próximos pagos" son fechas aún no generadas: se ven, pero solo se pagan desde "Pendientes de confirmar" (ocurrencias ya generadas). En la web, ✅ Pagado de un monto variable pide el monto con un cuadro del navegador. Los errores de `/api/web/recurring*` traen un `code` que la página traduce (ES/EN). Pausar elimina las ocurrencias futuras; la que ya venció sigue pendiente.
- 2026-12-04 — Fase 9, CSV (9.2.10): la columna `Recurrente` lleva la descripción con la que se pagó la ocurrencia (es la de la plantilla en ese momento, copiada al gasto), sin otra consulta; así sigue llena aunque la plantilla se borre o cambie de nombre.

## 1. Objetivo y alcance

- Registrar egresos por mensaje de Telegram, con conversión USD↔VES según la tasa.
- Pedir el resumen de un mes y recibirlo automáticamente el día 1.
- Cada usuario ve solo sus datos.

**Fuera de alcance:** ingresos (decisión del humano, 2026-12-04), recuperar la clave por email (6.1, cancelada), varias monedas además de USD/VES.

## 2. Autenticación

### 2.1 Conceptos

| Capa | Qué protege | Cómo |
|---|---|---|
| Webhook | Que solo Telegram llame al endpoint | `secret_token` en `setWebhook` + verificación del header |
| Usuario | Que solo el dueño de la cuenta use sus datos | Registro + login + sesión ligada al `telegram_user_id` |

### 2.2 Identificador

Al registrarse, el usuario elige **uno** (puede agregar el otro después con `/perfil`):

- **Teléfono:** botón "📱 Compartir mi teléfono" (`request_contact`). Solo se acepta si
  `contact.user_id === from.id`, y entonces se marca `phone_verified = 1`. Si lo escribe a mano,
  se acepta en formato E.164 (`+584121234567`; aceptar también `04121234567` y normalizar a +58) con `phone_verified = 0`.
- **Email:** validación de formato, se guarda en minúsculas y sin espacios. No se verifica en el MVP.

Ambos son únicos en la tabla `users`.

### 2.3 Reglas de clave

- Solo caracteres alfanuméricos `[A-Za-z0-9]`, entre 8 y 64.
- Al menos una letra y al menos un dígito.
- No puede ser igual al identificador ni contenerlo.
- Mensajes de error claros, por ejemplo: "La clave debe tener 8+ caracteres, letras y números, sin símbolos".

### 2.4 Hash

- PBKDF2-HMAC-SHA256 (`crypto.subtle.deriveBits`), salt de 16 bytes, salida de 32 bytes, en base64.
- Iteraciones en `PBKDF2_ITERATIONS` (por defecto `100000`, que es el máximo que acepta Workers).
- **Medir el CPU:** en el plan gratis el límite es 10 ms por request. Medir el login con `wrangler dev`
  y `wrangler tail` después del deploy. Si excede el límite, **detenerse y proponer opciones**
  (bajar iteraciones con el riesgo documentado, o pasar a Workers Paid). No decidirlo en silencio.
- Comparación en tiempo constante.

### 2.5 Flujos (paso a paso, estado en la tabla `conversations`)

**`/registro`**
1. Si `REGISTRATION_MODE=invite`, pide el código de invitación. Si no coincide, cuenta como intento fallido.
2. Si el `telegram_user_id` ya tiene cuenta → "Ya tienes cuenta, usa /login".
3. Pide el identificador: botón "📱 Compartir teléfono" o escribir el email o teléfono.
3b. Pide el nombre completo (opcional, botón "⏭ Omitir"; mismas reglas que `/nombre`; si no es válido, lo vuelve a pedir). Se guarda en `conversations` (no es secreto) y se crea con la cuenta.
4. Pide la clave. **Borra el mensaje** y valida las reglas.
5. Pide repetir la clave. **Borra el mensaje** y compara (en memoria, contra el hash recién calculado; nunca guardar la clave en `conversations`).
6. Crea el usuario y una sesión, y responde (con "¡Bienvenido/a, <nombre>!" si lo dio) "✅ Cuenta creada. Ya puedes registrar gastos. Prueba: /g 25 usd almuerzo #comida @efectivo".

**`/login`**
1. Pide el email o teléfono (o el botón para compartir teléfono).
2. Pide la clave. **Borra el mensaje.**
3. Para iniciar sesión, la cuenta debe pertenecer a ese `telegram_user_id`. Una cuenta queda ligada a la cuenta de Telegram con la que se registró.
4. Si todo está bien, crea la sesión. Si no, responde con un mensaje genérico ("Credenciales inválidas"), sin revelar si el identificador existe.

**`/logout`** revoca la sesión activa.
**`/clave`** cambia la clave: pide la actual, luego la nueva y su confirmación, borra los tres mensajes y revoca las otras sesiones.
**`/perfil`** muestra el nombre (si lo puso), el identificador enmascarado (`c***@gmail.com`, `+58412***4567`) y permite agregar el que falte. **`/nombre`** pone, cambia o quita el nombre completo (opcional; ver Decisiones 2026-12-03).
**`/cancelar`** aborta cualquier flujo en curso.

- Un flujo vence a los 10 minutos sin respuesta (`conversations.expires_at`).
- **Sesión:** dura `SESSION_TTL_DAYS` (por defecto 30) y se renueva sola con el uso (sliding expiration).
- **Bloqueo:** 5 intentos fallidos en 15 min (por `telegram_user_id` y por identificador) → bloqueo de 15 min con el mensaje "Demasiados intentos, espera 15 minutos".
- **Clave olvidada (MVP):** el admin la resetea con un script documentado en el README (`scripts/reset-password.ts`, ejecución manual ⚠️).

## 3. Modelo de datos

`migrations/0001_init.sql`

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id INTEGER NOT NULL UNIQUE,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,                 -- E.164
  phone_verified INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL,       -- base64
  password_salt TEXT NOT NULL,       -- base64
  password_iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- crypto.randomUUID()
  user_id INTEGER NOT NULL REFERENCES users(id),
  telegram_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_tg ON sessions(telegram_user_id, expires_at);

CREATE TABLE auth_attempts (
  key TEXT NOT NULL,                 -- 'tg:<id>' o 'id:<email|phone>'
  attempted_at TEXT NOT NULL DEFAULT (datetime('now')),
  success INTEGER NOT NULL
);
CREATE INDEX idx_attempts_key ON auth_attempts(key, attempted_at);

CREATE TABLE conversations (         -- estado de flujos de varios pasos (nunca claves en texto plano)
  telegram_user_id INTEGER PRIMARY KEY,
  flow TEXT NOT NULL,                -- 'register' | 'login' | 'change_password' | 'expense_draft' | ...
  step TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',   -- JSON
  expires_at TEXT NOT NULL
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  spent_on TEXT NOT NULL,            -- YYYY-MM-DD (America/Caracas)
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','VES')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  rate_milli INTEGER,                -- VES por USD × 1000
  amount_usd_cents INTEGER,
  amount_ves_cents INTEGER,
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pagado' CHECK (status IN ('Pagado','Pendiente','Parcial','Anulado')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_expenses_user_month ON expenses(user_id, spent_on);

CREATE TABLE rates (
  user_id INTEGER NOT NULL REFERENCES users(id),
  rate_date TEXT NOT NULL,           -- YYYY-MM-DD
  rate_milli INTEGER NOT NULL CHECK (rate_milli > 0),
  source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY (user_id, rate_date)
);
```

Las tareas de limpieza (sesiones vencidas, `auth_attempts` de más de 7 días, `conversations` vencidas) corren en el cron diario.

## 4. Catálogos (idénticos a la plantilla Excel)

Coincidencia: minúsculas, sin acentos; se acepta el alias exacto o un prefijo único.

**Categorías** (`#alias`)

| Canónico | Alias |
|---|---|
| Vivienda | vivienda, casa, alquiler, condominio |
| Servicios (luz, agua, internet) | servicios, luz, agua, internet, gas, telefono |
| Alimentación | alimentacion, comida, mercado, super |
| Transporte / Vehículo | transporte, carro, gasolina, taxi, vehiculo |
| Salud | salud, farmacia, medico |
| Educación | educacion, cursos, libros |
| Ropa y cuidado personal | ropa, personal |
| Tecnología / Trabajo | tecnologia, trabajo, tech |
| Entretenimiento | entretenimiento, ocio, salidas |
| Viajes | viajes, viaje |
| Deudas / Préstamos | deudas, prestamo |
| Comisiones bancarias | comisiones, banco |
| Regalos / Donaciones | regalos, donacion |
| Otros | otros |

**Métodos de pago** (`@alias`)

| Canónico | Alias |
|---|---|
| Efectivo USD | efectivousd, cash |
| Efectivo VES | efectivobs, efectivoves |
| Pago Móvil | pm, pagomovil |
| Transferencia VES | transf, transferencia |
| Tarjeta de débito | debito, td |
| Tarjeta de crédito | credito, tdc |
| Zelle | zelle |
| Binance / USDT | binance, usdt |
| Transferencia internacional | wire, intl |
| Otro | otro |

`@efectivo` se resuelve como Efectivo USD si la moneda es USD, y como Efectivo VES si es VES.

**Estados** (`!alias`): `!pagado` (por defecto), `!pendiente`, `!parcial`, `!anulado`.

**Listas propias por usuario** (migración `0003`, ver Decisiones): la lista base de arriba es igual
para todos y no se renombra. Cada usuario puede:

- agregar sus categorías y métodos (`/categorias agregar Mascotas`, `/metodos agregar Kontigo`):
  nombre de 2 a 40 caracteres (letras, números, espacios y `. , / ( ) & + ' -`), alias = nombre
  compacto sin acentos ni espacios, máximo 30 por tipo, sin chocar con un nombre o alias existente;
  códigos `uc<id>` / `um<id>` para `callback_data`;
- ocultar ítems base que no usa (`ocultar` / `mostrar`): no salen en botones, Mini App ni `/g`;
- borrar sus ítems propios (`borrar`). Los gastos guardan el nombre, así que conservan el texto.

Siempre queda al menos un ítem visible por tipo. Tablas: `custom_catalog_items`
(`user_id, kind, name, name_key`, único por `user_id, kind, name_key`) y `hidden_catalog_items`
(`user_id, code`).

## 5. Gramática de `/g`

```
/g <monto><moneda> [tokens...] <descripción...>
```

- **Moneda** (separada o pegada al monto): `usd`, `$`, `dolares` → USD; `ves`, `bs`, `bss`, `bolivares` → VES.
  Se aceptan `25$`, `$25`, `25usd`, `12000bs`, `12000 bs`.
- **Tokens** (en cualquier orden después del monto):
  - `t=<tasa>` tasa explícita
  - `d=<fecha>`: `YYYY-MM-DD`, `dd/mm`, `dd/mm/aaaa`, `hoy`, `ayer`
  - `#categoria`, `@metodo`, `!estado`
  - Desde 2026-12-03 la categoría y el método también se reconocen sin `#`/`@`: la última secuencia
    de 1 a 3 palabras completas que coincide exactamente con un alias o nombre (sin acentos,
    mayúsculas ni puntuación; sin prefijos) de la lista del usuario. Primero el método, después la
    categoría; `efectivo` sigue la moneda. Las palabras reconocidas salen de la descripción, salvo
    que sean la única palabra (`/g 50 usd mercado pm` → descripción "mercado"). `#`/`@` explícitos
    ganan. Lo que no se reconozca se pregunta con botones.
  - `// texto`: todo lo que viene después es la observación
- Las palabras restantes forman la **descripción** (obligatoria).
- Desde la Fase 3: un mensaje sin comando que empiece con un número se trata como `/g`.

**Parseo del monto**

- Si tiene `.` y `,` a la vez: el último separador es el decimal y el otro es de miles (`1.234,56` → 1234.56; `1,234.56` → 1234.56).
- Si solo tiene `,`: es decimal (`25,5` → 25.50).
- Si solo tiene `.`: si todos los grupos después del primero tienen exactamente 3 dígitos, son miles (`12.000` → 12000; `1.234.567`); si no, es decimal (`25.50`).
- Máximo 2 decimales y debe ser mayor que 0.
- El bot **siempre repite el monto que interpretó**, para que el usuario pueda deshacerlo.

**Resolución de la tasa** (función pura + repositorio)

1. `t=` explícito.
2. `rates[user, spent_on]`.
3. La tasa más reciente de los 3 días anteriores, avisando "Usé la tasa del dd/mm".
4. Si no hay ninguna: con VES, error "No tengo tasa para dd/mm. Envía /tasa 305,50 o agrega t=…"; con USD se guarda sin tasa (`amount_ves_cents = NULL`). Si después se carga la tasa de ese día con `/tasa`, el gasto se completa (ver 2.8b).

**Confirmación**

```
✅ Gasto #42 registrado
📅 02/12/2026 · Alimentación · Pago Móvil · Pagado
💸 Bs. 12.000,00 → $39.34 (tasa 305,00)
📝 mercado
[↩️ Deshacer] [⏳ Pendiente]      ← Fase 3
```

**Casos de prueba mínimos** (≥ 25 en `parse-expense.test.ts`):
`/g 25 usd almuerzo #comida @cash`, `/g 12.000 bs mercado #mercado @pm`,
`/g 1.234,56 ves t=305,5 luz #luz @transf d=ayer // factura nov`, `/g $25 uber #taxi @zelle !pendiente`,
errores: sin monto, monto 0, monto negativo, 3 decimales, moneda desconocida, sin descripción,
categoría desconocida, dos `#`, fecha inválida, `t=0`.

## 6. Comandos

| Comando | Requiere sesión | Descripción |
|---|---|---|
| `/start`, `/ayuda` | No | Bienvenida y ayuda según el estado (con o sin sesión) |
| `/registro`, `/login`, `/recuperar`, `/cancelar` | No | Ver §2.5 (`/recuperar`: ver Decisiones 2026-12-03) |
| `/logout`, `/clave`, `/perfil` | Sí | Ver §2.5 |
| `/nombre [nombre completo \| borrar]` | Sí | Nombre completo del perfil; sin argumento lo pide |
| `/g` | Sí | Registrar un gasto |
| `/tasa [valor] [d=fecha]` | Sí | Sin valor: muestra la tasa vigente. Con valor: la guarda (upsert) y completa los gastos de esa fecha que quedaron sin tasa |
| `/resumen [YYYY-MM \| MM \| anterior]` | Sí | Resumen del mes (por defecto, el mes en curso) |
| `/ultimos [n≤20]` | Sí | Últimos gastos con su ID |
| `/borrar <id>` | Sí | Pide confirmación con botón y luego borra |
| `/estado <id> <estado>` | Sí | Cambia el estado |
| `/exportar [YYYY-MM]` | Sí | CSV (Fase 4) |
| `/categorias [agregar\|ocultar\|mostrar\|borrar <nombre>]` | Sí | Lista las categorías con sus `#alias`; cambia la lista propia (§4) |
| `/metodos [agregar\|ocultar\|mostrar\|borrar <nombre>]` | Sí | Igual, para métodos de pago (`@alias`) |
| `/app` | Sí | Abre la Mini App (Fase 5) |
| `/presupuesto [<categoría> <monto $> \| <categoría> 0 \| borrar <categoría>]` | Sí | Sin argumentos: presupuestos del mes con barra de progreso. Con argumentos: define, cambia o quita (Fase 6.3) |
| `/menu` | Sí | Muestra el menú de botones (sin sesión: "Inicia sesión" + el teclado de login) |

**Formato de `/resumen`**

```
📊 Resumen de noviembre 2026
Total: $1,234.56 · Bs. 376.540,00 (38 gastos)
vs. octubre: +12 %

Por categoría
• Alimentación   $420.00  34 %
• Transporte     $210.00  17 %
…
Por método
• Pago Móvil     $500.00
…
⏳ Pendientes/parciales: 3 · $85.00
(Anulados excluidos. 2 gastos en USD sin tasa no suman al total en Bs.)
```

**CSV de `/exportar`:** UTF-8 con BOM, separador `,`, fechas ISO, decimales con punto. Columnas
(como el Excel): `Fecha,Descripción,Categoría,Moneda de pago,Monto pagado,Tasa (VES por USD),Monto USD,Monto VES,Método de pago,Estado,Observación`, más `Fuente tasa` (8.9) y `Recurrente` (9.2.10) al final.

## 7. Variables y secretos

| Nombre | Tipo | Dónde | Ejemplo |
|---|---|---|---|
| `BOT_TOKEN` | secret | `wrangler secret` / `.dev.vars` | de BotFather |
| `WEBHOOK_SECRET` | secret | ídem | `openssl rand -hex 32` |
| `REGISTRATION_CODE` | secret | ídem | código de invitación |
| `REGISTRATION_MODE` | var | `wrangler.jsonc` | `invite` |
| `PBKDF2_ITERATIONS` | var | `wrangler.jsonc` | `100000` |
| `SESSION_TTL_DAYS` | var | `wrangler.jsonc` | `30` |
| `TZ_NAME` | var | `wrangler.jsonc` | `America/Caracas` |
| `PUBLIC_URL` | `.dev.vars` (solo para el script) | | `https://gastos-bot.<sub>.workers.dev` |
| `MONTOSVE_API_KEY` | secret (opcional) | `wrangler secret` / `.dev.vars` | API key de montosve.com (6.2) |
| `ADMIN_TELEGRAM_ID` | var (opcional) | dashboard de Cloudflare / `.dev.vars` | tu id numérico de Telegram (8.2.3) |
| `RATE_SUSPICIOUS_PCT` | var (opcional) | ídem | `25` (8.5) |
| `OCR_MODEL` | var (opcional) | ídem | `@cf/meta/llama-4-scout-17b-16e-instruct` (8.6.1) |
| `OCR_DAILY_LIMIT_PER_USER` | var (opcional) | ídem | `15` (8.6.3) |
| `BACKUP_AGE_PUBLIC_KEY` | secreto de GitHub | Settings → Secrets → Actions | `age1…` (8.7.1) |

Cron en `wrangler.jsonc`:
- `"0 12 1 * *"`: resumen del mes anterior (08:00 en Caracas) a usuarios con sesión activa, por lotes (8.3).
- `"0 13 * * *"`: tasas del mercado (6.2) → backfill (8.4) → resúmenes mensuales pendientes → recordatorio "¿Tasa de hoy?" si el usuario no la cargó y no hay tasa BCV vigente (desactivable con `/recordatorio off`). Con la Fase 9, los recurrentes van antes del recordatorio (Decisiones 2026-12-04).
- `"30 21 * * *"`: tasas del mercado (17:30 en Caracas, después de que el BCV publica la del día hábil siguiente) → backfill → reintento de resúmenes que quedaron en error → limpieza → continuación de recurrentes.
- Cada trabajo queda en `job_runs` y no se repite en el mismo día (o mes) (8.2).

---

## 8. Fases y tareas

Leyenda: `[ ]` pendiente · `[x]` hecha · 👤 la hace el humano · ⚠️ Claude la ejecuta solo con confirmación.

### Fase 0 — Preparación

- [x] 👤 H1 Crear el bot con @BotFather y guardar `BOT_TOKEN`.
- [x] 👤 H2 Crear cuenta en Cloudflare y ejecutar `npx wrangler login` (o exportar `CLOUDFLARE_API_TOKEN`).
- [x] 👤 H3 Generar `WEBHOOK_SECRET` y `REGISTRATION_CODE`, y crear `.dev.vars` a partir de `.dev.vars.example`.
- [x] 0.1 Scaffold: `package.json` con los scripts de CLAUDE.md, `tsconfig` strict, ESLint, Prettier, Vitest con pool de Workers, `.gitignore` (`.dev.vars`, `.wrangler/`, `node_modules/`), `.dev.vars.example`.
- [x] 0.2 `wrangler.jsonc`: `name: gastos-bot`, `main: src/index.ts`, `compatibility_date` = la fecha de hoy, binding D1 `DB`, vars, crons, `assets.directory: ./public`.
- [x] 0.3 `npx wrangler d1 create gastos` y pegar el `database_id` (requiere H2).
- [x] 0.4 `migrations/0001_init.sql` (§3) y `npm run db:migrate:local`.
- [x] 0.5 `src/index.ts` con `GET /health` → 200 `ok`, más su test. `src/log.ts` con un logger que redacta secretos.

**Aceptación:** `npm test` en verde; `npm run dev` responde `/health`.

### Fase 1 — Autenticación

- [x] 1.1 `domain/credentials.ts`: validar email, normalizar teléfono a E.164 (+58), reglas de clave, enmascarar identificador. Con tests.
- [x] 1.2 `infra/crypto/password.ts`: `hashPassword`, `verifyPassword` (PBKDF2, tiempo constante). Tests: el mismo input con salts distintos da hashes distintos; verify ok/fail; respeta las iteraciones guardadas.
- [x] 1.3 Repos D1: users, sessions, auth_attempts, conversations. Tests de integración.
- [x] 1.4 Casos de uso `app/auth/*`: register, login, logout, changePassword, getActiveSession (sliding), rate limiting. Con tests (incluye bloqueo tras 5 fallos y la cuenta ligada a otro `telegram_user_id`).
- [x] 1.5 `bot/bot.ts`: grammY, `secretToken`, error handler y middleware `require-session` con la lista blanca de §6.
- [x] 1.6 Flujos `/registro`, `/login`, `/logout`, `/clave`, `/perfil`, `/cancelar`, `/start`, `/ayuda`, con `deleteMessage` en cada mensaje que trae clave y vencimiento a los 10 min.
- [x] 1.7 Tests de integración del webhook con updates simulados (interceptar la API de Telegram con un transformer de grammY; nunca llamar la API real en tests): sin secret → 401; sin sesión → mensaje de login; registro completo; login con clave mala; el mensaje con la clave se borra.
- [x] 1.8 `scripts/set-webhook.ts`: `setWebhook` (url `${PUBLIC_URL}/webhook`, `secret_token`, `allowed_updates: ["message","callback_query"]`, `drop_pending_updates: true`) y `setMyCommands` con descripciones en español.
- [x] 1.9 ⚠️ Medir el CPU de login y registro con `wrangler dev`. Si se acerca a 10 ms, detenerse y reportar (§2.4).

**Aceptación:** un usuario sin sesión no puede usar nada fuera de la lista blanca; registro, login, logout y cambio de clave funcionan en los tests de integración; ningún log contiene claves.

### Fase 2 — Gastos (MVP)

- [x] 2.1 `domain/money.ts`: conversiones y formato USD/VES. Con tests.
- [x] 2.2 `domain/parse-amount.ts`: tabla de casos de §5. Con tests.
- [x] 2.3 `domain/catalog.ts`: alias, acentos, prefijos únicos, `@efectivo` según moneda. Con tests.
- [x] 2.4 `domain/dates.ts`: hoy y ayer en Caracas, rango de un mes, parseo de `d=`. Con tests (incluye las 23:30 de Caracas, que ya son el día siguiente en UTC).
- [x] 2.5 `domain/parse-expense.ts`: ≥ 25 casos. En esta fase `#` y `@` son obligatorios; si faltan, error con un ejemplo.
- [x] 2.6 Repos D1 de expenses y rates, más `app/rates/resolve-rate.ts`. Con tests.
- [x] 2.7 `app/expenses/register-expense.ts` y el comando `/g` con la confirmación de §5.
- [x] 2.8 Comando `/tasa`.
- [x] 2.8b `/tasa` completa los gastos de esa fecha guardados sin tasa (solo `rate_milli IS NULL`; nunca reescribe uno con tasa) e informa cuántos.
- [x] 2.9 `domain/summary.ts`, `app/expenses/monthly-summary.ts` y `/resumen` con el formato de §6.
- [x] 2.10 Test de aislamiento: el usuario A no ve ni modifica gastos ni tasas del usuario B.
- [x] 2.11 ⚠️ Deploy: 👤 el humano ejecuta `wrangler secret put` para cada secreto; Claude corre `db:migrate:remote`, `deploy` y `webhook:set` tras su confirmación.
- [x] 2.12 👤 Prueba manual en Telegram: registro, login, `/g`, `/resumen`; otra cuenta de Telegram no puede usar los datos.

**Aceptación:** flujo completo en producción. `wrangler tail` sin errores durante la prueba.

### Fase 3 — Comodidad

- [x] 3.1 Si faltan `#` o `@`: borrador en `conversations` (flow `expense_draft`) y teclado inline para elegirlos. `callback_data` con códigos cortos (menos de 64 bytes).
- [x] 3.2 Botones en la confirmación: ↩️ Deshacer (válido 10 min) y ⏳ Pendiente.
- [x] 3.3 `/ultimos`, `/borrar` (con confirmación), `/estado`.
- [x] 3.4 Mensaje sin comando que empieza con un número → `/g`.
- [x] 3.5 Categoría o método desconocido → "¿Quisiste decir…?" con botones (distancia de Levenshtein ≤ 2).
- [x] 3.6 `/categorias` y `/metodos`: ver la lista con alias; agregar ítems propios, ocultar/mostrar los base, borrar los propios. Se usan en `/g`, botones y Mini App (migración `0003`).
- [x] 3.7 Números de gasto por usuario (`#1`, `#2`… para cada uno) en respuestas, `/ultimos`, `/borrar`, `/estado`, botones y Mini App (migración `0004`).
- [x] 3.8 Menú de botones (teclado fijo + ⚙️ Más) y alta de gasto y tasa paso a paso al tocar la acción; ver Decisiones 2026-12-03.
- [x] 3.9 "✏️ Cargar una tasa" pide primero el día (botones Hoy / Ayer / 📅 Otra fecha escrita; no acepta fechas futuras) y luego el valor.
- [x] 3.10 Nombre completo opcional en la cuenta (migración `0009`): `/nombre` en el bot, saludo al iniciar sesión, `/perfil`, y tarjeta "Tu nombre" en la pestaña Cuenta de la web (`POST /api/web/profile`).
- [x] 3.11 `/registro` pide el nombre completo (opcional) después del email o teléfono.

### Fase 4 — Automatización

- [x] 4.1 Handler `scheduled`: según la expresión cron, ejecutar el resumen mensual o la limpieza más el recordatorio de tasa.
- [x] 4.2 `/recordatorio on|off` (columna nueva en una migración `0002`).
- [x] 4.3 `/exportar` en CSV con `sendDocument` (`InputFile` desde `Uint8Array`).
- [x] 4.4 GitHub Actions: en cada PR → typecheck, lint, test; en push a `main` → `db:migrate:remote` y `deploy`.
- [x] 4.5 👤 Configurar los secretos de GitHub `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`.

### Fase 5 — Mini App

- [x] 5.1 `miniapp/init-data.ts`: validación HMAC (`secret = HMAC_SHA256(key="WebAppData", msg=BOT_TOKEN)`), `auth_date` < 24 h. Tests con vectores generados en el propio test.
- [x] 5.2 API: `GET /api/catalog`, `GET /api/summary?month=`, `GET /api/expenses?month=`, `POST /api/expenses` (reutiliza `register-expense`). Cada endpoint exige initData válido y sesión activa.
- [x] 5.3 `public/`: formulario (monto, moneda, tasa sugerida, descripción, categoría, método, estado, fecha, nota), pestaña de resumen con barras por categoría (SVG propio, sin librerías) y lista de gastos recientes. Usar las variables de tema de Telegram.
- [x] 5.4 Comando `/app` y `setChatMenuButton` con `web_app`.

### Fase 6 — Opcional

- [~] 6.1 ~~Verificar el email con un código de 6 dígitos y recuperar la clave por email.~~ **Cancelada** (ver Decisiones 2026-12-04).
- [x] 6.2 Tasa BCV automática con proveedor configurable, campo `source`, y respaldo manual si falla. (MontosVE: BCV dólar y euro + USDT Binance P2P; ver Decisiones 2026-12-03.)
- [x] 6.3 Presupuestos por categoría con alertas al 80 % y al 100 % (migración `0008`, `/presupuesto`, ⚙️ Más → 🎯 Presupuestos; ver Decisiones 2026-12-03). También en `/resumen` (y el resumen mensual automático) y en el dashboard web (`GET/POST /api/web/budgets`), donde se pueden definir, cambiar y quitar.
- [x] 6.4 Factura por foto: OCR con Workers AI (Llama 4 Scout), comercio debajo de `SENIAT`, `FECHA`, `TOTAL` en Bs. con la tasa de esa fecha; pregunta categoría y método (ver Decisiones 2026-12-03).

### Fase 7 — Web (login + dashboard)

Pedido del humano (ver Decisiones). Mismo repo y mismo Worker: páginas estáticas en `public/web/`
(HTML/CSS/JS vanilla + Chart.js 4.4.1 servido desde el propio Worker en `public/web/vendor/`) y API JSON en `/api/web/*`.

- Login con la misma cuenta (email o teléfono + clave). Sesión web propia en `web_sessions`
  (token aleatorio de 32 bytes en la cookie `__Host-gb_session`, `Secure; HttpOnly; SameSite=Strict`;
  en la base solo el SHA-256). Dura `SESSION_TTL_DAYS`. Las sesiones web y las del bot son
  independientes: una no habilita la otra.
- Fuerza bruta: mismo bloqueo (5 fallos → 15 min) por identificador (`id:`) y por IP (`ip:`).
- Todo POST exige `content-type: application/json` y `Origin` igual al del Worker (CSRF).
- `/clave` y `scripts/reset-password.ts` revocan también las sesiones web. El cron diario borra las vencidas.
- Dashboard por rango de fechas (por defecto el mes en curso): totales, dona por categoría, dona por
  método y barras por día (por mes si el rango supera 62 días). `Anulado` no suma.
- Gastos: formulario de alta (igual a la Mini App) y lista con filtros: rango de fechas, categoría,
  método, estado y monto en USD (mín./máx.); paginada (50 por página) y exportable a CSV con los
  mismos filtros. Rango máximo: 366 días.

- [x] 7.1 Dominio: filtros (`expense-filter.ts`) y serie por día/mes (`summary.ts`).
- [x] 7.2 Sesiones web: migración `0005`, repo, login/logout/sesión, revocación al cambiar la clave y limpieza.
- [x] 7.3 API `/api/web/*` (login, logout, me, catalog, dashboard, expenses GET/POST, export.csv) con tests de aislamiento.
- [x] 7.4 Frontend `public/web/` (login, dashboard con gráficos, gastos con filtros) y cabeceras de seguridad.
- [x] 7.6 Raíz `/` → `/web/`, Mini App en `/miniapp/` y logo.
- [x] 7.7 `/recuperar` en el bot (sin sesión, cuenta atada al Telegram) con tests.
- [x] 7.8 Web: "¿Olvidaste tu clave?" con enlace de un solo uso por Telegram (migración `0006`), pestaña "Cuenta" (cambiar clave, cerrar todas las sesiones) y tests.
- [x] 7.9 `/g` y texto libre reconocen la categoría y el método sin `#`/`@` (§5), con tests.
- [x] 7.10 Dashboard web: tarjeta de presupuestos del mes de la fecha "Hasta" (barras, definir, cambiar, quitar), con tests de API y aislamiento.
- [x] 7.11 Login web: botón "📝 Crear cuenta en Telegram" con enlace profundo `t.me/<bot>?start=registro` (el bot inicia `/registro`); el @usuario sale de `GET /api/web/bot` (público, desde `getMe`, sin variable nueva).
- [x] 7.12 Web: botón de modo claro/oscuro y selector de idioma ES (Venezuela) / EN (Estados Unidos), guardados en el navegador; ver Decisiones 2026-12-03.
- [x] 7.13 "🖥 Abrir el dashboard" en el bot (`/web`, ⚙️ Más y 📊 Resumen): enlace de un solo uso que abre la web con la sesión iniciada (migración `0010`); ver Decisiones 2026-12-03.
- [x] 7.5 👤 Prueba manual en el navegador (incluye recuperar la clave desde la web y `/recuperar`).

### Fase 8 — Riesgos y bugs (según `docs/AUDIT.md`)

Orden: 8.0 → 8.1 → 8.2 → 8.3 → el resto. La Fase 9 depende de 8.2 y 8.3 (despachador de cron e idempotencia).

- [x] 8.0 Agregar a CLAUDE.md, sección "Reglas de operación":
  1. todo trabajo de cron es idempotente y queda registrado en `job_runs`;
  2. ninguna invocación (request o cron) puede depender de una consulta o un `fetch` por usuario sin cota: se agrega por SQL, se procesa por lotes y se respetan 50 consultas D1 y 50 subrequests;
  3. las fechas de recurrencia se calculan en America/Caracas, con tests de fin de mes y años bisiestos.

**8.1 Bloqueo cruzado web → bot (H1, seguridad)**

- [x] 8.1.1 Separar las claves de intentos. Login web: `ip:<ip>` y `web:id:<id>`. `/login` del bot: `tg:<id>` e `id:<id>` (sin cambios). El login web **no** consulta ni escribe `id:`, y el bot no consulta `web:id:`.
- [x] 8.1.2 `setNewPassword` y el login exitoso limpian también `web:id:` (como hoy hacen con `id:`).
- [x] 8.1.3 Límite adicional por IP en el login web: 20 intentos por hora (clave `ip:` con su propia ventana, o una nueva `ipH:`).
- [x] 8.1.4 Tests: 5 fallos en la web no bloquean el `/login` del bot de esa cuenta; 5 fallos en la web sí bloquean la web; 5 fallos en el bot siguen bloqueando el bot; `/recuperar` limpia ambos.

**8.2 Cron: despachador, idempotencia y alertas (S5, H2)**

- [x] 8.2.1 Migración: `job_runs(job TEXT, run_key TEXT, status TEXT CHECK (status IN ('running','ok','error')), started_at, finished_at, detail TEXT, PRIMARY KEY (job, run_key))`. `run_key` = fecha de Caracas (`YYYY-MM-DD`), o `YYYY-MM:<user_id>` para el resumen de cada usuario.
- [x] 8.2.2 `runScheduled` pasa a ser un despachador que ejecuta en orden los trabajos de cada cron. Cada trabajo se salta si ya tiene `ok` para su `run_key`; si falla, queda en `error` y el siguiente cron lo reintenta.
  - 09:00 (`0 13 * * *`): tasas → backfill (8.4) → resúmenes mensuales pendientes (8.3) → recurrentes (Fase 9) → recordatorio.
  - 17:30 (`30 21 * * *`): tasas → backfill → limpieza → recurrentes (ver Decisiones 2026-12-04).
  - Día 1 (`0 12 1 * *`): resúmenes mensuales (8.3).
- [x] 8.2.3 Variable `ADMIN_TELEGRAM_ID`. Aviso al admin cuando un trabajo termina en `error`, cuando MontosVE falla en dos ejecuciones seguidas y cuando una tasa se descarta por sospechosa (8.5). Máximo un aviso por trabajo y día.
- [x] 8.2.4 Tests del despachador: orden, salto por idempotencia, reintento tras `error`, aviso al admin sin repetir.

**8.3 Cron dentro de los límites del plan gratis (H2)**

- [x] 8.3.1 Resumen mensual: una consulta con los gastos de los dos meses de **todos** los usuarios con sesión activa, más una consulta de todos los presupuestos; se agrupan en memoria y se reutilizan `summarize` y `budgetLines`. Al enviar cada mensaje, se marca `job_runs('monthly_report', 'YYYY-MM:<user_id>')`.
- [x] 8.3.2 Como máximo 40 envíos por invocación. Si quedan usuarios pendientes, el cron de las 09:00 de los días siguientes envía el resto (los que no tienen la marca).
- [x] 8.3.3 Recordatorio de tasa: una sola consulta (sesiones activas ⨝ usuarios con recordatorio ⨝ sin tasa propia hoy) y como máximo 40 envíos.
- [x] 8.3.4 Test de presupuesto de consultas: con 60 usuarios en D1 local, contar las llamadas a `DB.prepare`/`batch` por invocación (envoltorio espía) y verificar ≤ 45 consultas y ≤ 40 envíos; y que una segunda invocación completa el resto sin duplicar.

**8.4 Backfill también tras la descarga automática (H3)**

- [x] 8.4.1 Después de guardar tasas de MontosVE, completar los gastos con `rate_milli IS NULL` cuya fecha esté en los últimos `MARKET_LOOKBACK_DAYS` días, usando `resolveRate` del dueño del gasto. Como máximo 20 por ejecución, con `DB.batch`. Nunca toca gastos que ya tienen tasa.
- [x] 8.4.2 Tests: un gasto en USD sin tasa se completa cuando llega el BCV; uno con tasa no cambia; se respeta el tope.

**8.5 Revisión de sensatez de las tasas (H4)**

- [x] 8.5.1 Variable `RATE_SUSPICIOUS_PCT` (por defecto 25). Antes del `upsert`, comparar cada cotización con la última guardada del mismo mercado y par; si la variación supera el umbral, **no se guarda**, se loguea y se avisa al admin (8.2.3). La carga manual con `/tasa` no tiene este control.
- [x] 8.5.2 Tests: variación normal se guarda; ×10 se descarta y avisa; primera cotización (sin historial) se guarda.

**8.6 OCR (H5)**

- [x] 8.6.1 Variable `OCR_MODEL` (por defecto el actual, `@cf/meta/llama-4-scout-17b-16e-instruct`) leída desde `env`.
- [x] 8.6.2 Distinguir errores de Workers AI:
  - cuota diaria agotada → "📷 La lectura de facturas llegó a su límite de hoy; vuelve a estar disponible a las 8:00 p. m. (hora de Caracas). Mientras tanto, regístrala con ➕ Nuevo gasto." y aviso al admin;
  - modelo restringido (403 / 5035) → mensaje de no disponible y aviso al admin;
  - otros → el mensaje actual.
- [x] 8.6.3 Límite por usuario `OCR_DAILY_LIMIT_PER_USER` (por defecto 15) con un contador diario en D1 (tabla `usage_counters(user_id, kind, day, count)` o equivalente). Al llegar al límite, el mismo mensaje con ➕ Nuevo gasto.
- [x] 8.6.4 Fecha de la factura con más de 90 días de antigüedad → se muestra con los botones "✅ Es correcta" / "📅 Usar hoy" antes de seguir (posible error de lectura del año).
- [ ] 8.6.5 ⚠️ Medir en producción, con 3 facturas reales, las Neurons por lectura (dashboard de Workers AI) y el CPU (`wrangler tail`) con la foto más grande y con la de ~1280 px. Anotar en `docs/AUDIT.md` y proponer el tamaño. **No cambiar la selección de foto sin esa medición**, porque las facturas largas pueden necesitar más resolución.
- [x] 8.6.6 Tests con el binding simulado: cuota agotada, 403, límite por usuario, fecha vieja.

**8.7 Respaldos (H8)**

- [x] 8.7.1 👤 Generar un par de claves con `age-keygen`, guardar la privada fuera del repo y cargar la pública como secreto de GitHub `BACKUP_AGE_PUBLIC_KEY`. _(Hecho por el humano el 2026-12-14; el deploy de ese día hizo el primer respaldo cifrado.)_
- [x] 8.7.2 Workflow `backup.yml`: semanal (domingo 06:00 UTC) y manual (`workflow_dispatch`). `wrangler d1 export gastos --remote --output backup.sql` → `gzip` → cifrado con `age` → artifact con retención de 90 días. **Nunca subir el SQL sin cifrar.**
- [x] 8.7.3 `deploy.yml`: antes de "Apply D1 migrations", el mismo respaldo cifrado (solo si hay migraciones nuevas: comparar con `wrangler d1 migrations list --remote`).
- [x] 8.7.4 `docs/RUNBOOK.md`: descargar el artifact, descifrar, restaurar en una D1 local y en una base remota nueva, y apuntar `wrangler.jsonc` a ella.
- [ ] 8.7.5 ⚠️ Prueba de restauración en local con un respaldo real y comparación de conteos por tabla. Anotar la fecha en el RUNBOOK.

**8.8 Avisos de cuenta y cabeceras (H6, H7)**

- [x] 8.8.1 Aviso por Telegram en cada inicio de sesión web (con clave o con enlace del bot): "🖥 Nuevo inicio de sesión en la web (dd/mm hh:mm, navegador aproximado)", con el botón "🚫 No fui yo", que revoca todas las sesiones web y sugiere `/clave`.
- [ ] 8.8.2 `public/_headers` para `/miniapp/*`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` y una CSP que permita el script de `https://telegram.org` y `frame-ancestors https://web.telegram.org`. ⚠️ 👤 Probar la Mini App en el móvil, en Telegram Desktop y en Telegram Web antes de cerrar la tarea; si algo falla, revertir la CSP y dejar solo las otras dos cabeceras. _(Cabeceras agregadas en `public/_headers` y verificadas con `wrangler dev`; falta la prueba manual en los tres clientes.)_
- [x] 8.8.3 Tests del aviso y del botón "No fui yo".

**8.9 Trazabilidad de la tasa (S3)**

- [x] 8.9.1 Migración: `expenses.rate_source TEXT` (nullable; los gastos existentes quedan en `NULL` = "anterior").
- [x] 8.9.2 `registerExpense` guarda `rate.source` (`explicit`, `exact`, `bcv`, `recent`); el backfill de `/tasa` guarda `exact` y el de 8.4 guarda la fuente que devuelva `resolveRate`.
- [x] 8.9.3 CSV: columna nueva **al final**, `Fuente tasa` (no cambia el orden actual). Web: la fuente aparece en el detalle o tooltip del gasto.
- [x] 8.9.4 `/resumen`: si el mes mezcla BCV con tasas propias, una línea "Tasas usadas: 30 BCV · 2 propias".

**8.10 (Opcional — requiere decisión del humano) Preferencia BCV/USDT**

- [x] 8.10.1 ~~⚠️ Antes de implementar, preguntar.~~ **Descartada** (decisión del humano, 2026-12-04: se mantiene BCV). Si se aprueba: `users.preferred_rate_source` ∈ {`bcv`, `usdt`}, `resolveRate` usa el mercado preferido en el nivel "automático", `/tasa fuente bcv|usdt` y selector en web → Cuenta. El euro BCV nunca se usa para convertir.

**8.11 PBKDF2 (S10)**

- [ ] 8.11.1 Revisar en las métricas del Worker si hubo errores `exceededCpu` en los últimos 7 días y anotarlo en `docs/AUDIT.md`. Si los hay, detenerse y proponer las opciones ya documentadas en Decisiones (1.9).

**8.12 Cierre**

- [x] 8.12.1 Actualizar `docs/USE_CASES.md` (avisos de inicio de sesión, límites de OCR, fuente de la tasa) y `docs/AUDIT.md` (estado de cada hallazgo).
- [ ] 8.12.2 ⚠️ Merge a `main` (despliega solo) y 👤 prueba manual: login web con aviso, 5 fallos web sin bloquear el bot, factura por foto, `/resumen`.

**Aceptación de la Fase 8:** H1–H8 resueltos o con decisión registrada; ningún cron depende de una consulta por usuario; correr un cron dos veces no duplica envíos; existe un respaldo cifrado restaurado al menos una vez.

### Fase 9 — Gastos recurrentes

Pedido del humano. Una **plantilla** (alquiler, internet, condominio, suscripciones) genera una
**ocurrencia** en cada fecha que le toca. La ocurrencia se convierte en un gasto normal al pagarla
(modo `confirm`) o sola (modo `auto`).

**9.0 Reglas**

| Campo | Valores |
|---|---|
| Monto | fijo (`amount_cents` + `currency`) o **variable** (luz, agua: se pide en cada ocurrencia) |
| Frecuencia | `monthly` (día 1–31), `semimonthly` (dos días; por defecto 15 y último), `weekly` (día de la semana), `yearly` (día y mes) |
| Modo | `confirm` (por defecto): aviso con botones. `auto`: registra el gasto como Pagado y avisa. **Monto variable ⇒ siempre `confirm`** |
| Aviso previo | `remind_days_before` de 0 a 7 (por defecto 0) |
| Vigencia | `start_date`, `end_date` opcional, pausada o activa |

- Fechas en America/Caracas. Día 29–31 en un mes que no lo tiene → último día del mes. "Último" = último día del mes.
- Si el cron no corrió algún día, se generan las ocurrencias atrasadas de hasta 31 días hacia atrás.
- **Pagar una ocurrencia** = `registerExpense` con los datos de la plantilla. Así el gasto recibe su `#n`, la tasa vigente con su `rate_source` (8.9) y el aviso de presupuesto. `spent_on` = día de la confirmación (el pago real) o la fecha elegida con 📅. En modo `auto`, `spent_on` = `due_date`.
- La categoría y el método se guardan por **nombre**, como en `expenses`. Si al pagar ya no existen en el catálogo del usuario (oculto o borrado), se piden con los botones del borrador (`expense_draft`).
- Si se borra con `/borrar` el gasto de una ocurrencia, la ocurrencia vuelve a `pending` (en el caso de uso, no por FK) para que no se pierda en silencio.
- Máximo `MAX_RECURRING_PER_USER` (por defecto 50) plantillas activas por usuario.
- Los gastos generados cuentan en presupuestos y resúmenes como cualquier otro. Las ocurrencias pendientes no.

**9.1 Modelo de datos** (migración nueva)

```sql
CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','VES')),
  amount_cents INTEGER,                         -- NULL = monto variable
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly','semimonthly','weekly','yearly')),
  day_of_month INTEGER,                         -- monthly, yearly y primer día de semimonthly
  second_day_of_month INTEGER,                  -- semimonthly; 0 = último día
  weekday INTEGER,                              -- weekly: 1 = lunes … 7 = domingo
  month_of_year INTEGER,                        -- yearly
  mode TEXT NOT NULL DEFAULT 'confirm' CHECK (mode IN ('confirm','auto')),
  remind_days_before INTEGER NOT NULL DEFAULT 0 CHECK (remind_days_before BETWEEN 0 AND 7),
  start_date TEXT NOT NULL,
  end_date TEXT,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (amount_cents IS NULL OR amount_cents > 0),
  CHECK (NOT (amount_cents IS NULL AND mode = 'auto'))
);
CREATE INDEX idx_recurring_user ON recurring_expenses(user_id, paused);

CREATE TABLE recurring_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recurring_id INTEGER NOT NULL REFERENCES recurring_expenses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','skipped')),
  expense_id INTEGER,                           -- expenses.id del gasto creado
  reminded_at TEXT,
  followup_at TEXT,                             -- recordatorio a los 3 días (una sola vez)
  resolved_at TEXT,
  UNIQUE (recurring_id, due_date)               -- idempotencia de la generación
);
CREATE INDEX idx_occ_user_status ON recurring_occurrences(user_id, status, due_date);

ALTER TABLE expenses ADD COLUMN recurring_id INTEGER;  -- sin FK: el gasto sobrevive si se borra la plantilla
```

**9.2 Tareas**

- [x] 9.2.1 Migración del 9.1.
- [x] 9.2.2 `src/domain/recurrence.ts` (puro): `occurrencesBetween(rule, from, to)` y `nextOccurrence(rule, after)`. Tests: días 29, 30 y 31; febrero en año bisiesto y no bisiesto; quincenal con "último"; semanal; anual del 29/02; `start_date` y `end_date`; pausadas; alcance de 31 días.
- [x] 9.2.3 Repos D1 y casos de uso (`src/app/recurring/`): crear, editar, pausar, reanudar, eliminar (los gastos ya generados se conservan), listar, pagar, cambiar el monto, elegir otra fecha y omitir una ocurrencia. Tests de aislamiento entre usuarios y del límite por usuario.
- [x] 9.2.4 Trabajo `recurring` en el despachador de las 09:00 (8.2.2), después de tasas y backfill:
  1. una consulta con las plantillas activas que tienen fechas por generar;
  2. `INSERT … ON CONFLICT DO NOTHING` por lotes con `DB.batch`;
  3. ocurrencias `auto` → `registerExpense` + aviso;
  4. avisos de `confirm`, avisos previos y recordatorio a los 3 días.
  Respeta el presupuesto de 8.3 (≤ 45 consultas, ≤ 40 envíos); lo que no alcance queda para la siguiente ejecución. Idempotente con `job_runs`.
- [x] 9.2.5 `/borrar` de un gasto con ocurrencia → la ocurrencia vuelve a `pending`. Con test.
- [x] 9.2.6 Bot:
  - `/recurrente`: asistente con botones: descripción → monto y moneda, o "Variable" → categoría → método → frecuencia (Mensual · Quincenal · Semanal · Anual) → día(s) → modo (Pedir confirmación · Registrar solo) → aviso previo → resumen y ✅ Guardar.
  - Versión de una línea, que reutiliza el parser de `/g` (monto, moneda, categoría y método sin `#`/`@`) con estos tokens extra: `mensual | quincenal | semanal | anual`, `dia=5`, `dias=15,ultimo`, `dia=lunes`, `fecha=15/01`, `auto`, `aviso=1`, `desde=`, `hasta=`. Ejemplo: `/recurrente 20 usd internet zelle mensual dia=5`.
  - `/recurrentes`: lista con la próxima fecha y los botones ⏸️ Pausar / ▶️ Reanudar · ✏️ Editar · 🗑️ Eliminar (con confirmación).
  - Aviso de ocurrencia: "🔁 Internet · $20.00 · vence hoy" con los botones ✅ Pagado · ✏️ Otro monto · 📅 Otra fecha · ⏭️ Omitir (si el monto es variable, pide el monto primero).
  - Entrada 🔁 Recurrentes en ⚙️ Más. `callback_data` corto.
- [x] 9.2.7 Resumen (`/resumen`, el mensual automático y la web): sección "🔁 Recurrentes del mes: 5 · $120.00 — 3 pagados · 1 pendiente · 1 omitido" y **proyección**: "Gastado $800 + por pagar $150 = proyectado $950". Los montos variables usan el último pago de esa plantilla, marcados "≈".
- [x] 9.2.8 Web: sección "Recurrentes" en la pestaña Gastos (tabla, crear, editar, pausar, eliminar) y tarjeta "Próximos pagos (7 días) / Pendientes de confirmar" en el Dashboard, con acción ✅ Pagado. Endpoints `/api/web/recurring*` con la protección CSRF existente. Textos en ES y EN (`public/web/i18n.js`).
- [x] 9.2.9 Mini App: lista de próximos pagos con ✅ Pagado (sin edición).
- [x] 9.2.10 CSV: columna `Recurrente` (descripción de la plantilla, o vacío) al final, después de `Fuente tasa`.
- [x] 9.2.11 Aviso al crear una plantilla cuyo monto mensual equivalente supere por sí solo el 80 % del presupuesto de su categoría.
- [x] 9.2.12 Actualizar `docs/USE_CASES.md` (nueva sección "Gastos recurrentes"), README y la ayuda del bot (`/ayuda`).
- [x] 9.2.13 ⚠️ Merge a `main` y 👤 prueba manual: un mensual fijo con vencimiento hoy, uno variable, uno `auto` y uno quincenal; verificar avisos, pago, omisión, `/borrar` del gasto generado, resumen y dashboard. _(Desplegada el 2026-12-14; prueba aprobada por el humano el 2026-12-16.)_

**Aceptación de la Fase 9:** correr el cron dos veces no duplica ocurrencias ni gastos; las fechas de fin de mes y de años bisiestos son correctas; toda ocurrencia tiene camino para resolverse (pagar, omitir o volver a pendiente); el resumen y el dashboard muestran los recurrentes y la proyección.

---

## 9. Riesgos conocidos

- **CPU de 10 ms (plan gratis):** PBKDF2 es lo más caro. Medir en 1.9. Lo demás es liviano.
  Prueba previa (Node 22, sin Workers): 100000 iteraciones ≈ 17 ms, 50000 ≈ 8 ms, 20000 ≈ 3 ms.
  Medido en producción (2026-12-02, `wrangler tail`): paso de clave del login = 37 ms de CPU
  (outcome ok); el resto de requests 4–6 ms. Se mantiene 100000 y se vigila (ver Decisiones).
  Es muy probable que login, registro y `/clave` superen el límite con 100000. Pendiente de decisión
  (ver 1.9).
- **Cron en UTC:** documentado en §7.
- **Workers no acepta PBKDF2 con más de 100000 iteraciones**, y no hay bcrypt ni argon2 nativos.
- **Telegram reintenta el webhook si no recibe 200:** responder rápido y que los handlers sean idempotentes cuando aplique (deduplicar por `update_id` si hace falta).
- **Límites por invocación del plan gratis** (también en los cron): 50 consultas D1, 50 subrequests y 10 ms de CPU. Sin 8.3, el resumen mensual falla desde unos 17 usuarios activos (ver `docs/AUDIT.md`, H2).
- **Workers AI:** 10.000 Neurons/día compartidas por todos los modelos, con reinicio a las 00:00 UTC (20:00 en Caracas); al agotarse, las llamadas fallan. Cloudflare puede restringir modelos al plan pago (en julio de 2026 lo hizo con algunos): por eso `OCR_MODEL` es configurable (8.6).
- **MontosVE es el único proveedor de tasas** (plan gratis: 500 consultas/mes, 3 días de historial). Si falla, queda la carga manual; 8.2.3 avisa al admin y 8.4 completa los gastos cuando la tasa vuelve.
- **D1 Time Travel cubre solo 7 días** en el plan gratis: no reemplaza los respaldos cifrados de 8.7.
