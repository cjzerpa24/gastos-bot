import { InlineKeyboard, Keyboard } from "grammy";
import type { BotContext } from "./context";

/**
 * Button menu (reply keyboard always visible at the bottom of the chat). A tap sends the
 * label as a plain message; `menuAction` maps it back to an action.
 */
export const MENU = {
  expense: "➕ Nuevo gasto",
  rates: "💱 Tasas",
  summary: "📊 Resumen",
  latest: "🧾 Últimos",
  export: "📤 Exportar",
  more: "⚙️ Más",
} as const;

/** Menu for users without a session: only public actions (CLAUDE.md, security rule 2). */
export const ANON_MENU = {
  login: "🔑 Iniciar sesión",
  register: "📝 Crear cuenta",
  recover: "🆘 Olvidé mi clave",
} as const;

export type MenuAction = keyof typeof MENU;
export type AnonMenuAction = keyof typeof ANON_MENU;

const byLabel = new Map<string, MenuAction>(
  Object.entries(MENU).map(([k, v]) => [v, k as MenuAction]),
);
const anonByLabel = new Map<string, AnonMenuAction>(
  Object.entries(ANON_MENU).map(([k, v]) => [v, k as AnonMenuAction]),
);

export const menuAction = (text: string | undefined) => byLabel.get(text?.trim() ?? "");
export const anonMenuAction = (text: string | undefined) => anonByLabel.get(text?.trim() ?? "");

export const mainKeyboard = () =>
  new Keyboard()
    .text(MENU.expense)
    .text(MENU.rates)
    .row()
    .text(MENU.summary)
    .text(MENU.latest)
    .row()
    .text(MENU.export)
    .text(MENU.more)
    .resized()
    .persistent();

export const anonKeyboard = () =>
  new Keyboard()
    .text(ANON_MENU.login)
    .text(ANON_MENU.register)
    .row()
    .text(ANON_MENU.recover)
    .resized()
    .persistent();

/** The keyboard that matches the user's state right now. */
export const menuFor = (ctx: BotContext) => (ctx.app.session ? mainKeyboard() : anonKeyboard());

/**
 * Inline buttons, callback_data `mn:<action>` (well under the 64-byte limit).
 * "⚙️ Más" lists the less frequent actions; the others are follow-ups of a menu answer.
 */
export const MN = {
  categories: "mn:cat",
  methods: "mn:met",
  market: "mn:mkt",
  reminder: "mn:rem",
  reminderOn: "mn:remon",
  reminderOff: "mn:remoff",
  profile: "mn:prof",
  password: "mn:pwd",
  app: "mn:app",
  help: "mn:help",
  logout: "mn:out",
  setRate: "mn:setrate",
  rateToday: "mn:rd:0",
  rateYesterday: "mn:rd:1",
  rateOther: "mn:rd:x",
  previousSummary: "mn:sumprev",
  budgets: "mn:bud",
  budgetAdd: "mn:budadd",
  currencyUsd: "mn:cur:USD",
  currencyVes: "mn:cur:VES",
  web: "mn:web",
  recurring: "mn:rec",
} as const;

export const moreKeyboard = () =>
  new InlineKeyboard()
    .text("🗂 Categorías", MN.categories)
    .text("💳 Métodos de pago", MN.methods)
    .row()
    .text("📈 Tasas por día", MN.market)
    .text("🔔 Recordatorio", MN.reminder)
    .row()
    .text("🎯 Presupuestos", MN.budgets)
    .text("🔁 Recurrentes", MN.recurring)
    .row()
    .text("👤 Perfil", MN.profile)
    .text("🔐 Cambiar clave", MN.password)
    .row()
    .text("📱 Abrir la app", MN.app)
    .text("🖥 Abrir el dashboard", MN.web)
    .row()
    .text("❓ Ayuda", MN.help)
    .row()
    .text("🚪 Cerrar sesión", MN.logout);

export const ratesKeyboard = () =>
  new InlineKeyboard().text("✏️ Cargar una tasa", MN.setRate).text("📈 Por día", MN.market);

export const summaryKeyboard = () =>
  new InlineKeyboard()
    .text("◀️ Mes anterior", MN.previousSummary)
    .text("🖥 Ver en el dashboard", MN.web);

export const reminderKeyboard = (enabled: boolean) =>
  new InlineKeyboard().text(
    enabled ? "🔕 Desactivar" : "🔔 Activar",
    enabled ? MN.reminderOff : MN.reminderOn,
  );

export const currencyKeyboard = () =>
  new InlineKeyboard()
    .text("💵 Dólares (USD)", MN.currencyUsd)
    .text("🇻🇪 Bolívares (Bs.)", MN.currencyVes);
