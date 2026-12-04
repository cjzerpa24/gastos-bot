/**
 * Registers the webhook and the command list with Telegram.
 * Usage: npm run webhook:set   (reads BOT_TOKEN, WEBHOOK_SECRET, PUBLIC_URL from .dev.vars)
 * Never prints the token or the secret.
 */

const COMMANDS: { command: string; description: string }[] = [
  { command: "menu", description: "Mostrar el menú de botones" },
  { command: "g", description: "Registrar un gasto: /g 25 usd almuerzo comida efectivo" },
  { command: "tasa", description: "Ver las tasas del día o guardar la tuya" },
  { command: "mercado", description: "Tasas BCV y USDT por día" },
  { command: "resumen", description: "Resumen del mes" },
  { command: "ultimos", description: "Últimos gastos" },
  { command: "borrar", description: "Borrar un gasto por ID" },
  { command: "estado", description: "Cambiar el estado de un gasto" },
  { command: "exportar", description: "Exportar el mes en CSV" },
  { command: "presupuesto", description: "Presupuestos por categoría con avisos" },
  { command: "recurrente", description: "Crear un gasto recurrente (alquiler, internet…)" },
  { command: "recurrentes", description: "Ver y pagar tus gastos recurrentes" },
  { command: "categorias", description: "Ver, agregar u ocultar categorías" },
  { command: "metodos", description: "Ver, agregar u ocultar métodos de pago" },
  { command: "recordatorio", description: "Activar/desactivar el recordatorio de tasa" },
  { command: "app", description: "Abrir la Mini App" },
  { command: "web", description: "Abrir el dashboard web (sin clave)" },
  { command: "perfil", description: "Ver tu perfil" },
  { command: "nombre", description: "Poner o cambiar tu nombre" },
  { command: "clave", description: "Cambiar tu clave" },
  { command: "recuperar", description: "Olvidé mi clave" },
  { command: "login", description: "Iniciar sesión" },
  { command: "registro", description: "Crear tu cuenta" },
  { command: "logout", description: "Cerrar sesión" },
  { command: "cancelar", description: "Cancelar el proceso en curso" },
  { command: "ayuda", description: "Ayuda" },
];

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name} in .dev.vars`);
    process.exit(1);
  }
  return v;
}

async function call(token: string, method: string, body: unknown): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json: { ok: boolean; description?: string } = await res.json();
  if (!json.ok) throw new Error(`${method} failed: ${json.description ?? res.status}`);
  console.log(`✔ ${method}`);
}

async function main(): Promise<void> {
  const token = required("BOT_TOKEN");
  const secret = required("WEBHOOK_SECRET");
  const publicUrl = required("PUBLIC_URL").replace(/\/+$/, "");
  if (!/^https:\/\//.test(publicUrl)) throw new Error("PUBLIC_URL must start with https://");

  await call(token, "setWebhook", {
    url: `${publicUrl}/webhook`,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  await call(token, "setMyCommands", { commands: COMMANDS, language_code: "es" });
  await call(token, "setMyCommands", { commands: COMMANDS });
  await call(token, "setChatMenuButton", {
    menu_button: { type: "web_app", text: "Gastos", web_app: { url: `${publicUrl}/miniapp/` } },
  });
  console.log(`Webhook set to ${publicUrl}/webhook`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
