import { InlineKeyboard, type Bot } from "grammy";
import { revokeWebAccess } from "../app/auth/session";
import { CARACAS_OFFSET_MS, formatDayMonth, todayCaracas } from "../domain/dates";
import { describeUserAgent } from "../domain/user-agent";
import { log } from "../log";
import type { BotContext } from "./context";

/** Callback of "🚫 No fui yo" (PLAN 8.8.1). Works without a bot session: it only removes access. */
export const WEB_LOGIN_NOT_ME = "wl:no";

export const msgWebLogin = {
  notMe:
    "🔒 Listo: cerré todas tus sesiones en la web y anulé los enlaces al dashboard.\n" +
    "Cambia tu clave ahora con /clave (o /recuperar si no la recuerdas).",
  noAccount: "No encontré una cuenta para este Telegram.",
} as const;

function caracasTime(now: Date): string {
  const t = new Date(now.getTime() + CARACAS_OFFSET_MS);
  const hh = String(t.getUTCHours()).padStart(2, "0");
  const mm = String(t.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** The Telegram notice sent on every web login (password or bot link). */
export function webLoginNotice(now: Date, userAgent: string | null) {
  return {
    text:
      `🖥 Nuevo inicio de sesión en la web (${formatDayMonth(todayCaracas(now))} ${caracasTime(now)}, ` +
      `${describeUserAgent(userAgent)}).\nSi no fuiste tú, toca el botón.`,
    keyboard: new InlineKeyboard().text("🚫 No fui yo", WEB_LOGIN_NOT_ME),
  };
}

/** Registered before the session middleware. */
export function registerWebLoginCallbacks(bot: Bot<BotContext>): void {
  bot.callbackQuery(WEB_LOGIN_NOT_ME, async (ctx) => {
    const revoked = await revokeWebAccess(ctx.app.deps, ctx.from.id);
    log.info("web_access_revoked_by_owner", { revoked });
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(revoked ? msgWebLogin.notMe : msgWebLogin.noAccount);
  });
}
