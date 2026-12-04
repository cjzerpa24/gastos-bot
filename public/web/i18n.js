// Gastos web — theme and language preferences (PLAN 7.12).
// Loaded synchronously in <head> (CSP forbids inline scripts) so the saved theme is applied
// before the first paint. Preferences live in localStorage, per browser; nothing is sent to the
// server. The bot and the Mini App stay in Spanish (CLAUDE.md).
"use strict";

(function () {
  const root = document.documentElement;
  const KEY_THEME = "gastos.theme";
  const KEY_LANG = "gastos.lang";

  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode or blocked storage: the choice lasts until the page is closed.
    }
  }

  // ---------- dictionaries
  // Values are strings with {placeholders}, or functions of the vars (plurals).
  const es = {
    "pref.themeToDark": "Cambiar a modo oscuro",
    "pref.themeToLight": "Cambiar a modo claro",
    "pref.language": "Idioma",

    "login.tagline": "Entra con la misma cuenta del bot de Telegram.",
    "login.identifier": "Email o teléfono",
    "login.identifierPh": "tu@correo.com o 04121234567",
    "login.password": "Clave",
    "login.submit": "Entrar",
    "login.forgot": "¿Olvidaste tu clave?",
    "login.noAccount": "¿No tienes cuenta?",
    "login.signup": "📝 Crear cuenta en Telegram",
    "login.signupFallback": "Créala en el bot de Telegram con /registro.",
    "login.signupFallbackBot": "O escribe /registro a @{bot}.",
    "login.sessionEnded": "Tu sesión terminó. Entra de nuevo.",
    "login.allClosed": "Cerraste todas tus sesiones.",

    "forgot.title": "Recuperar clave",
    "forgot.text":
      "Escribe tu email o teléfono. Te enviaremos un enlace al chat del bot en Telegram para elegir una clave nueva.",
    "forgot.submit": "Enviar enlace por Telegram",
    "forgot.botHint": "También puedes escribir /recuperar en el bot.",
    "forgot.back": "‹ Volver a entrar",

    "reset.title": "Clave nueva",
    "reset.rules": "8 a 64 caracteres, solo letras y números, con al menos una letra y un número.",
    "reset.password": "Clave nueva",
    "reset.confirm": "Repite la clave",
    "reset.submit": "Guardar clave",
    "reset.mismatch": "Las claves no coinciden.",
    "reset.done": "✅ Clave cambiada. Entra con tu clave nueva.",

    "nav.dashboard": "Dashboard",
    "nav.expenses": "Gastos",
    "nav.account": "Cuenta",
    "nav.logout": "Salir",

    "dash.range": "Rango",
    "dash.month": "Este mes",
    "dash.prev": "Mes anterior",
    "dash.last30": "Últimos 30 días",
    "dash.year": "Este año",
    "dash.from": "Desde",
    "dash.to": "Hasta",
    "dash.view": "Ver",
    "dash.totalUsd": "Total USD",
    "dash.totalVes": "Total Bs.",
    "dash.count": "Gastos",
    "dash.pending": "Pendientes / parciales",
    "dash.byCategory": "Por categoría",
    "dash.byMethod": "Por método de pago",
    "dash.byDay": "Por día",
    "dash.byMonth": "Por mes",
    "dash.empty": "Sin gastos en este rango.",
    "dash.footnote": "Montos en USD. Los gastos anulados no suman.",
    "dash.tooltip": ({ name, amount, pct, count }) =>
      ` ${name}: ${amount} · ${pct} % · ${count} ${count === 1 ? "gasto" : "gastos"}`,

    "budget.title": "Presupuestos",
    "budget.titleMonth": "Presupuestos · {month}",
    "budget.empty":
      "Aún no tienes presupuestos. Define cuánto quieres gastar al mes por categoría (en dólares) y el bot te avisa al llegar al 80 % y al 100 %.",
    "budget.category": "Categoría",
    "budget.amount": "Máximo al mes (USD)",
    "budget.save": "Guardar",
    "budget.hint":
      'Toca un presupuesto para cambiarlo; 0 lo quita. Se muestra el mes de la fecha "Hasta".',
    "budget.line": "{spent} de {limit} · {pct} % · ",
    "budget.left": "quedan {amount}",
    "budget.over": "te pasaste {amount}",
    "budget.remove": "Quitar presupuesto",
    "budget.removeOf": "Quitar el presupuesto de {category}",
    "budget.confirmRemove": "¿Quitar el presupuesto de {category}?",
    "budget.removed": "🗑 Quitaste el presupuesto de {category}.",
    "budget.saved": "✅ Presupuesto de {category}: {amount} al mes.",
    "budget.alert100": "🔴 Llegaste al presupuesto de {category} de {month}: {amounts}.",
    "budget.alertN":
      "🟡 Vas por el {threshold} % del presupuesto de {category} de {month}: {amounts}.",
    "budget.alertAmounts": "{spent} de {limit} ({pct} %)",

    "exp.new": "➕ Nuevo gasto",
    "exp.amount": "Monto",
    "exp.currency": "Moneda",
    "exp.rate": "Tasa (Bs por USD)",
    "exp.description": "Descripción",
    "exp.descriptionPh": "almuerzo",
    "exp.category": "Categoría",
    "exp.method": "Método",
    "exp.status": "Estado",
    "exp.date": "Fecha",
    "exp.note": "Nota (opcional)",
    "exp.submit": "Registrar gasto",
    "exp.choose": "Elige…",
    "exp.rateBcv": "Tasa BCV del {date}",
    "exp.rateOwn": "Tu tasa del {date}",
    "exp.noRate": "Sin tasa cargada. Para gastos en Bs. es obligatoria.",
    "exp.needRate": "Indica la tasa para convertir a USD.",
    "exp.saved": "✅ Gasto #{number} registrado: {amount} · {description}",

    "filter.from": "Desde",
    "filter.to": "Hasta",
    "filter.category": "Categoría",
    "filter.method": "Método",
    "filter.status": "Estado",
    "filter.min": "Mín. USD",
    "filter.max": "Máx. USD",
    "filter.apply": "Filtrar",
    "filter.clear": "Limpiar",
    "filter.allF": "Todas",
    "filter.allM": "Todos",

    "list.date": "Fecha",
    "list.description": "Descripción",
    "list.category": "Categoría",
    "list.method": "Método",
    "list.status": "Estado",
    "list.amount": "Monto",
    "list.summary": ({ count, total }) =>
      `${count} ${count === 1 ? "gasto" : "gastos"} · total ${total} (sin anulados)`,
    "list.none": "No hay gastos con estos filtros.",
    "list.prev": "‹ Anterior",
    "list.next": "Siguiente ›",
    "list.page": "Página {page} de {pages}",
    "rate.tip": "Tasa {rate} · {source}",
    "rate.src.bcv": "BCV",
    "rate.src.exact": "tasa propia del día",
    "rate.src.recent": "tasa propia de un día anterior",
    "rate.src.explicit": "tasa indicada al registrar",
    "rate.src.old": "fuente no registrada",

    "acct.nameTitle": "Tu nombre",
    "acct.nameLabel": "Nombre completo",
    "acct.nameHint": "Se muestra aquí y en el saludo del bot. Déjalo vacío para quitarlo.",
    "acct.nameSave": "Guardar nombre",
    "acct.nameSaved": "✅ Listo, te llamaré {name}.",
    "acct.nameRemoved": "🗑 Quité tu nombre del perfil.",
    "acct.changePassword": "Cambiar clave",
    "acct.current": "Clave actual",
    "acct.new": "Clave nueva",
    "acct.confirm": "Repite la clave nueva",
    "acct.closesOthers": "Se cerrarán tus otras sesiones (bot y web). Esta ventana sigue abierta.",
    "acct.mismatch": "Las claves nuevas no coinciden.",
    "acct.changed": "✅ Clave cambiada. Cerré tus otras sesiones (bot y web).",
    "acct.sessions": "Sesiones",
    "acct.sessionsText":
      "Cierra la sesión en el bot de Telegram y en todos los navegadores, incluido este.",
    "acct.logoutAll": "Cerrar todas las sesiones",
    "acct.confirmLogoutAll": "¿Cerrar la sesión en el bot y en todos los navegadores?",
    "acct.forgotTitle": "¿Olvidaste tu clave?",
    "acct.forgotText":
      "Escribe /recuperar en el bot, o usa “¿Olvidaste tu clave?” al entrar: te llega un enlace por Telegram.",

    "status.Pagado": "Pagado",
    "status.Pendiente": "Pendiente",
    "status.Parcial": "Parcial",
    "status.Anulado": "Anulado",

    "error.unexpected": "Error inesperado.",
  };

  const en = {
    "pref.themeToDark": "Switch to dark mode",
    "pref.themeToLight": "Switch to light mode",
    "pref.language": "Language",

    "login.tagline": "Sign in with the same account you use in the Telegram bot.",
    "login.identifier": "Email or phone",
    "login.identifierPh": "you@email.com or 04121234567",
    "login.password": "Password",
    "login.submit": "Sign in",
    "login.forgot": "Forgot your password?",
    "login.noAccount": "Don't have an account?",
    "login.signup": "📝 Sign up in Telegram",
    "login.signupFallback": "Create it in the Telegram bot with /registro.",
    "login.signupFallbackBot": "Or send /registro to @{bot}.",
    "login.sessionEnded": "Your session ended. Please sign in again.",
    "login.allClosed": "You signed out of all your sessions.",

    "forgot.title": "Reset password",
    "forgot.text":
      "Enter your email or phone. We'll send a link to the bot's Telegram chat so you can choose a new password.",
    "forgot.submit": "Send link via Telegram",
    "forgot.botHint": "You can also send /recuperar to the bot.",
    "forgot.back": "‹ Back to sign in",

    "reset.title": "New password",
    "reset.rules": "8 to 64 characters, letters and numbers only, with at least one of each.",
    "reset.password": "New password",
    "reset.confirm": "Repeat the password",
    "reset.submit": "Save password",
    "reset.mismatch": "The passwords don't match.",
    "reset.done": "✅ Password changed. Sign in with your new password.",

    "nav.dashboard": "Dashboard",
    "nav.expenses": "Expenses",
    "nav.account": "Account",
    "nav.logout": "Sign out",

    "dash.range": "Range",
    "dash.month": "This month",
    "dash.prev": "Last month",
    "dash.last30": "Last 30 days",
    "dash.year": "This year",
    "dash.from": "From",
    "dash.to": "To",
    "dash.view": "Show",
    "dash.totalUsd": "Total USD",
    "dash.totalVes": "Total Bs.",
    "dash.count": "Expenses",
    "dash.pending": "Pending / partial",
    "dash.byCategory": "By category",
    "dash.byMethod": "By payment method",
    "dash.byDay": "By day",
    "dash.byMonth": "By month",
    "dash.empty": "No expenses in this range.",
    "dash.footnote": "Amounts in USD. Voided expenses don't count.",
    "dash.tooltip": ({ name, amount, pct, count }) =>
      ` ${name}: ${amount} · ${pct}% · ${count} ${count === 1 ? "expense" : "expenses"}`,

    "budget.title": "Budgets",
    "budget.titleMonth": "Budgets · {month}",
    "budget.empty":
      "You have no budgets yet. Set how much you want to spend per month in each category (in dollars) and the bot warns you at 80% and 100%.",
    "budget.category": "Category",
    "budget.amount": "Monthly limit (USD)",
    "budget.save": "Save",
    "budget.hint": 'Tap a budget to change it; 0 removes it. Shows the month of the "To" date.',
    "budget.line": "{spent} of {limit} · {pct}% · ",
    "budget.left": "{amount} left",
    "budget.over": "{amount} over",
    "budget.remove": "Remove budget",
    "budget.removeOf": "Remove the {category} budget",
    "budget.confirmRemove": "Remove the {category} budget?",
    "budget.removed": "🗑 Removed the {category} budget.",
    "budget.saved": "✅ {category} budget: {amount} per month.",
    "budget.alert100": "🔴 You reached your {category} budget for {month}: {amounts}.",
    "budget.alertN": "🟡 You're at {threshold}% of your {category} budget for {month}: {amounts}.",
    "budget.alertAmounts": "{spent} of {limit} ({pct}%)",

    "exp.new": "➕ New expense",
    "exp.amount": "Amount",
    "exp.currency": "Currency",
    "exp.rate": "Rate (Bs per USD)",
    "exp.description": "Description",
    "exp.descriptionPh": "lunch",
    "exp.category": "Category",
    "exp.method": "Method",
    "exp.status": "Status",
    "exp.date": "Date",
    "exp.note": "Note (optional)",
    "exp.submit": "Add expense",
    "exp.choose": "Choose…",
    "exp.rateBcv": "BCV rate of {date}",
    "exp.rateOwn": "Your rate of {date}",
    "exp.noRate": "No rate saved. It's required for expenses in Bs.",
    "exp.needRate": "Enter the rate to convert to USD.",
    "exp.saved": "✅ Expense #{number} added: {amount} · {description}",

    "filter.from": "From",
    "filter.to": "To",
    "filter.category": "Category",
    "filter.method": "Method",
    "filter.status": "Status",
    "filter.min": "Min. USD",
    "filter.max": "Max. USD",
    "filter.apply": "Filter",
    "filter.clear": "Clear",
    "filter.allF": "All",
    "filter.allM": "All",

    "list.date": "Date",
    "list.description": "Description",
    "list.category": "Category",
    "list.method": "Method",
    "list.status": "Status",
    "list.amount": "Amount",
    "list.summary": ({ count, total }) =>
      `${count} ${count === 1 ? "expense" : "expenses"} · total ${total} (excluding voided)`,
    "list.none": "No expenses match these filters.",
    "list.prev": "‹ Previous",
    "list.next": "Next ›",
    "list.page": "Page {page} of {pages}",
    "rate.tip": "Rate {rate} · {source}",
    "rate.src.bcv": "BCV",
    "rate.src.exact": "own rate of that day",
    "rate.src.recent": "own rate of an earlier day",
    "rate.src.explicit": "rate entered with the expense",
    "rate.src.old": "source not recorded",

    "acct.nameTitle": "Your name",
    "acct.nameLabel": "Full name",
    "acct.nameHint": "Shown here and in the bot's greeting. Leave it empty to remove it.",
    "acct.nameSave": "Save name",
    "acct.nameSaved": "✅ Done, I'll call you {name}.",
    "acct.nameRemoved": "🗑 Removed your name from your profile.",
    "acct.changePassword": "Change password",
    "acct.current": "Current password",
    "acct.new": "New password",
    "acct.confirm": "Repeat the new password",
    "acct.closesOthers":
      "Your other sessions (bot and web) will be closed. This window stays open.",
    "acct.mismatch": "The new passwords don't match.",
    "acct.changed": "✅ Password changed. I closed your other sessions (bot and web).",
    "acct.sessions": "Sessions",
    "acct.sessionsText": "Sign out of the Telegram bot and every browser, including this one.",
    "acct.logoutAll": "Sign out everywhere",
    "acct.confirmLogoutAll": "Sign out of the bot and every browser?",
    "acct.forgotTitle": "Forgot your password?",
    "acct.forgotText":
      "Send /recuperar to the bot, or use “Forgot your password?” when signing in: you'll get a link in Telegram.",

    "status.Pagado": "Paid",
    "status.Pendiente": "Pending",
    "status.Parcial": "Partial",
    "status.Anulado": "Voided",

    "error.unexpected": "Unexpected error.",
  };

  // Server messages (src/web/api.ts, src/http/common.ts) are Spanish; translate the known ones
  // for display. Anything unknown is shown as the server sent it.
  const SERVER_EN = {
    "Mes inválido. Usa AAAA-MM.": "Invalid month. Use YYYY-MM.",
    "Datos inválidos.": "Invalid data.",
    "Los presupuestos van en dólares.": "Budgets are in dollars.",
    "Monto inválido. Ejemplo: 300 (0 para quitarlo).":
      "Invalid amount. Example: 300 (0 removes it).",
    "Monto demasiado alto.": "Amount too high.",
    "Elige una categoría.": "Choose a category.",
    "No había presupuesto para esa categoría.": "There was no budget for that category.",
    "Escribe tu email o teléfono y tu clave.": "Enter your email or phone and your password.",
    "Demasiados intentos, espera 15 minutos.": "Too many attempts, wait 15 minutes.",
    "Email/teléfono o clave incorrectos.": "Wrong email/phone or password.",
    "Escribe tu email o teléfono. Ejemplo: tu@correo.com":
      "Enter your email or phone. Example: you@email.com",
    "El enlace venció o ya se usó. Pide uno nuevo en “¿Olvidaste tu clave?”.":
      "The link expired or was already used. Ask for a new one in “Forgot your password?”.",
    "La clave actual no es correcta.": "The current password is wrong.",
    "La nueva clave debe ser distinta de la actual.":
      "The new password must be different from the current one.",
    "Origen no permitido.": "Origin not allowed.",
    "Se espera JSON.": "JSON expected.",
    "Inicia sesión.": "Please sign in.",
    "No encontrado.": "Not found.",
    "Error inesperado. Intenta de nuevo.": "Unexpected error. Please try again.",
    "Solicitud muy grande.": "Request too large.",
    "JSON inválido.": "Invalid JSON.",
    "Monto inválido. Ejemplo: 25,50": "Invalid amount. Example: 25.50",
    "Moneda inválida: usa USD o VES.": "Invalid currency: use USD or VES.",
    "Tasa inválida. Ejemplo: 305,50": "Invalid rate. Example: 305.50",
    "Fecha inválida.": "Invalid date.",
    "La descripción es obligatoria (máximo 200 caracteres).":
      "The description is required (200 characters max).",
    "Elige un método de pago.": "Choose a payment method.",
    "Estado inválido.": "Invalid status.",
    "Fecha inválida. Usa AAAA-MM-DD.": "Invalid date. Use YYYY-MM-DD.",
    "Rango de fechas inválido (desde ≤ hasta, máximo 366 días).":
      "Invalid date range (from ≤ to, 366 days max).",
    "Filtro demasiado largo.": "Filter too long.",
    "Si la cuenta existe, te enviamos un enlace por Telegram (al chat del bot). Vence en 15 minutos.":
      "If the account exists, we sent you a link via Telegram (in the bot's chat). It expires in 15 minutes.",
    "❌ La clave no puede contener tu email ni tu teléfono. Elige otra.":
      "❌ The password can't contain your email or phone. Choose another one.",
    "Error inesperado.": "Unexpected error.",
    "El enlace venció o ya se usó. Pide uno nuevo en el bot (⚙️ Más → 🖥 Abrir el dashboard) o entra con tu clave.":
      "The link expired or was already used. Ask the bot for a new one (⚙️ Más → 🖥 Abrir el dashboard) or sign in with your password.",
    "El nombre debe tener entre 2 y 60 caracteres.": "The name must be 2 to 60 characters long.",
    "Usa solo letras y espacios (también acentos, ñ, apóstrofo, guion y punto).":
      "Use only letters and spaces (accents, ñ, apostrophes, hyphens and dots are fine too).",
  };
  const PASSWORD_BASE = "❌ La clave debe tener 8+ caracteres, letras y números, sin símbolos";
  const PASSWORD_EN = {
    " (máximo 64). Ejemplo: Ahorro2025xy": " (64 max). Example: Ahorro2025xy",
    " ni espacios ni acentos. Ejemplo: Ahorro2025xy": ", spaces or accents. Example: Ahorro2025xy",
    ": te falta al menos una letra. Ejemplo: Ahorro2025xy":
      ": it needs at least one letter. Example: Ahorro2025xy",
    ": te falta al menos un número. Ejemplo: Ahorro2025xy":
      ": it needs at least one number. Example: Ahorro2025xy",
  };

  const DICTS = { es, en };
  let lang = read(KEY_LANG) === "en" ? "en" : "es";

  function t(key, vars) {
    const v = vars || {};
    const entry = DICTS[lang][key] ?? es[key] ?? key;
    if (typeof entry === "function") return entry(v);
    return entry.replace(/\{(\w+)\}/g, (m, name) => (name in v ? String(v[name]) : m));
  }

  function serverText(text) {
    if (lang !== "en" || !text) return text;
    if (SERVER_EN[text]) return SERVER_EN[text];
    if (text.startsWith(PASSWORD_BASE)) {
      const tail = PASSWORD_EN[text.slice(PASSWORD_BASE.length)];
      if (tail)
        return `❌ The password needs 8+ characters, letters and numbers, no symbols${tail}`;
    }
    const noRate = /^No tengo tasa para (\d{4}-\d{2}-\d{2})\. Indica la tasa\.$/.exec(text);
    if (noRate) return `I have no rate for ${noRate[1]}. Enter the rate.`;
    return text;
  }

  /** Static text: data-i18n (textContent) and data-i18n-<attr> (attributes). */
  function apply(scope) {
    const base = scope || document;
    base.querySelectorAll("[data-i18n]").forEach((n) => {
      n.textContent = t(n.dataset.i18n);
    });
    for (const attr of ["placeholder", "title", "aria-label"]) {
      const data = `i18n${attr.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase())}`;
      base.querySelectorAll(`[data-i18n-${attr}]`).forEach((n) => {
        n.setAttribute(attr, t(n.dataset[data]));
      });
    }
  }

  // ---------- theme
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function effectiveTheme() {
    const explicit = root.dataset.theme;
    if (explicit === "light" || explicit === "dark") return explicit;
    return media && media.matches ? "dark" : "light";
  }

  const saved = read(KEY_THEME);
  if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  root.lang = lang === "en" ? "en-US" : "es-VE";

  const listeners = [];
  const notify = (what) => listeners.forEach((fn) => fn(what));
  if (media && media.addEventListener) {
    media.addEventListener("change", () => {
      if (!root.dataset.theme) notify("theme");
    });
  }

  window.GastosPrefs = {
    t,
    apply,
    serverText,
    get lang() {
      return lang;
    },
    setLang(next) {
      if ((next !== "es" && next !== "en") || next === lang) return;
      lang = next;
      write(KEY_LANG, next);
      root.lang = next === "en" ? "en-US" : "es-VE";
      apply();
      notify("lang");
    },
    get theme() {
      return effectiveTheme();
    },
    toggleTheme() {
      const next = effectiveTheme() === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      write(KEY_THEME, next);
      notify("theme");
    },
    onChange(fn) {
      listeners.push(fn);
    },
  };
})();
