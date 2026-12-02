import { setRateReminder } from "../../app/scheduled/jobs";
import type { BotContext } from "../context";
import { commandArgs } from "./expenses";

/** `/recordatorio on|off` */
export async function reminderCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const arg = commandArgs(ctx).toLowerCase();
  if (arg === "on" || arg === "off") {
    await setRateReminder(ctx.app.deps, session.userId, arg === "on");
    await ctx.reply(
      arg === "on"
        ? "🔔 Listo: te recordaré la tasa cada día a las 9:00 si no la has cargado."
        : "🔕 Listo: ya no te recordaré la tasa.",
    );
    return;
  }
  const user = await ctx.app.deps.users.findById(session.userId);
  await ctx.reply(
    `Recordatorio de tasa: ${user?.rateReminder ? "🔔 activado" : "🔕 desactivado"}.\n` +
      "Usa /recordatorio on o /recordatorio off.",
  );
}
