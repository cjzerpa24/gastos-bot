import { InputFile } from "grammy";
import { exportMonthCsv } from "../../app/expenses/export-csv";
import { monthLabel, parseMonthArg } from "../../domain/dates";
import type { BotContext } from "../context";
import { invalidMonth } from "../format-expenses";
import { commandArgs } from "./expenses";

/** `/exportar [YYYY-MM]` — sends the month as a CSV document. */
export async function exportCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const month = parseMonthArg(commandArgs(ctx), ctx.app.deps.now());
  if (!month.ok) {
    await ctx.reply(invalidMonth.replaceAll("/resumen", "/exportar"));
    return;
  }
  const csv = await exportMonthCsv(ctx.app.deps, session.userId, month.value);
  if (csv.count === 0) {
    await ctx.reply(`No hay gastos en ${monthLabel(month.value)} para exportar.`);
    return;
  }
  await ctx.replyWithDocument(new InputFile(csv.bytes, csv.filename), {
    caption: `📎 ${csv.count} gastos de ${monthLabel(month.value)}`,
  });
}
