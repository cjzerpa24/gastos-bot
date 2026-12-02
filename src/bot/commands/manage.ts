import {
  changeStatus,
  deleteExpense,
  getExpense,
  latestExpenses,
  MAX_LATEST,
} from "../../app/expenses/manage-expenses";
import { findStatus } from "../../domain/catalog";
import type { BotContext } from "../context";
import { expenseLine } from "../format-expenses";
import { deleteConfirmKeyboard } from "../keyboards";
import { commandArgs } from "./expenses";

function parseId(raw: string | undefined): number | null {
  const n = Number((raw ?? "").replace(/^#/, ""));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** `/ultimos [n≤20]` */
export async function latestCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const arg = commandArgs(ctx);
  const n = arg ? Number(arg) : undefined;
  if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > MAX_LATEST)) {
    await ctx.reply(`❌ Uso: /ultimos 10 (máximo ${MAX_LATEST}).`);
    return;
  }
  const rows = await latestExpenses(ctx.app.deps, session.userId, n);
  if (rows.length === 0) {
    await ctx.reply("Aún no tienes gastos. Prueba: /g 25 usd almuerzo #comida @efectivo");
    return;
  }
  await ctx.reply([`🧾 Últimos ${rows.length} gastos`, ...rows.map(expenseLine)].join("\n"));
}

/** `/borrar <id>` — asks for confirmation with a button. */
export async function deleteCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const id = parseId(commandArgs(ctx));
  if (!id) {
    await ctx.reply("❌ Uso: /borrar 42 (mira los IDs con /ultimos).");
    return;
  }
  const e = await getExpense(ctx.app.deps, session.userId, id);
  if (!e) {
    await ctx.reply(`No encontré el gasto #${id}.`);
    return;
  }
  await ctx.reply(`¿Borrar este gasto?\n${expenseLine(e)}`, {
    reply_markup: deleteConfirmKeyboard(e.number),
  });
}

/** `/estado <id> <estado>` */
export async function statusCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const [rawId, rawStatus] = commandArgs(ctx).split(/\s+/);
  const id = parseId(rawId);
  const status = rawStatus ? findStatus(rawStatus.replace(/^!/, "")) : null;
  if (!id || !status?.ok) {
    await ctx.reply("❌ Uso: /estado 42 pendiente (pagado, pendiente, parcial o anulado).");
    return;
  }
  const e = await changeStatus(ctx.app.deps, session.userId, id, status.value);
  await ctx.reply(
    e
      ? `✅ Gasto #${id} ahora está ${e.status}.\n${expenseLine(e)}`
      : `No encontré el gasto #${id}.`,
  );
}

export async function confirmDelete(ctx: BotContext, id: number): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const ok = await deleteExpense(ctx.app.deps, session.userId, id);
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(ok ? `🗑 Gasto #${id} borrado.` : `No encontré el gasto #${id}.`);
}
