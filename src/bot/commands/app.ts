import { InlineKeyboard } from "grammy";
import { issueWebLoginLink } from "../../app/auth/web-link";
import type { BotContext } from "../context";

/** `/app` — opens the Mini App served from this Worker's static assets. */
export function makeAppCommand(publicUrl: () => string | undefined) {
  return async (ctx: BotContext): Promise<void> => {
    const url = publicUrl();
    if (!url) {
      await ctx.reply("😕 La app aún no está disponible. Intenta de nuevo en un momento.");
      return;
    }
    await ctx.reply("📱 Abre la app para registrar gastos y ver tu resumen:", {
      reply_markup: new InlineKeyboard().webApp("📱 Abrir Gastos", `${url}/miniapp/`),
    });
  };
}

export const msgWebLink = {
  unavailable: "😕 El dashboard aún no está disponible. Intenta de nuevo en un momento.",
  ready:
    "🖥 Toca el botón para abrir tu dashboard web con la sesión iniciada.\n" +
    "🔒 El enlace sirve una sola vez y vence en 5 minutos. No lo reenvíes.",
  button: "🖥 Abrir el dashboard",
};

/**
 * `/web` and "🖥 Abrir el dashboard": a one-time link that opens the web dashboard signed in
 * (PLAN 7.13). The token goes in the `#` fragment so it never reaches server logs.
 */
export function makeWebCommand(publicUrl: () => string | undefined) {
  return async (ctx: BotContext): Promise<void> => {
    const session = ctx.app.session;
    if (!session) return;
    const url = publicUrl();
    if (!url) {
      await ctx.reply(msgWebLink.unavailable);
      return;
    }
    const link = await issueWebLoginLink(ctx.app.deps, session.userId);
    await ctx.reply(msgWebLink.ready, {
      reply_markup: new InlineKeyboard().url(msgWebLink.button, `${url}/web/#login=${link.token}`),
    });
  };
}
