import { InlineKeyboard } from "grammy";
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
