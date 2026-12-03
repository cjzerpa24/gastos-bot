import { setFullName } from "../../app/auth/profile";
import { MAX_FULL_NAME, type FullNameError } from "../../domain/full-name";
import { clearFlow, setFlow, type BotContext } from "../context";
import { commandArgs } from "./expenses";

export const FULL_NAME_FLOW = "full_name";

/** Words that remove the name instead of setting it. */
const REMOVE_WORDS = new Set(["borrar", "quitar", "eliminar", "-"]);

export const msgFullName = {
  ask: (current: string | null) =>
    (current ? `👤 Tu nombre: ${current}\n\n` : "") +
    "✏️ Escribe tu nombre completo (ej.: María Pérez)" +
    (current ? ", «borrar» para quitarlo," : "") +
    " o /cancelar.",
  saved: (name: string) => `✅ Listo, te llamaré ${name}.`,
  removed: "🗑 Quité tu nombre del perfil.",
  error: (e: FullNameError) =>
    e === "length"
      ? `❌ El nombre debe tener entre 2 y ${MAX_FULL_NAME} caracteres. Ejemplo: María Pérez`
      : "❌ Usa solo letras y espacios (también acentos, ñ, apóstrofo, guion y punto). Ejemplo: María Pérez",
};

async function save(ctx: BotContext, raw: string): Promise<boolean> {
  const session = ctx.app.session;
  if (!session) return true;
  const remove = REMOVE_WORDS.has(raw.trim().toLowerCase());
  const r = await setFullName(ctx.app.deps, session.userId, remove ? null : raw);
  if (!r.ok) {
    if (r.error !== "not_found") await ctx.reply(msgFullName.error(r.error));
    return r.error === "not_found";
  }
  await ctx.reply(r.value ? msgFullName.saved(r.value) : msgFullName.removed);
  return true;
}

/** `/nombre [nombre completo | borrar]` — without arguments it asks for the name. */
export async function fullNameCommand(ctx: BotContext): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const args = commandArgs(ctx);
  if (args) {
    await save(ctx, args);
    return;
  }
  const user = await ctx.app.deps.users.findById(session.userId);
  await setFlow(ctx, FULL_NAME_FLOW, "ask");
  await ctx.reply(msgFullName.ask(user?.fullName ?? null));
}

/** Flow step: the next text is the name; an invalid one keeps the flow open. */
export async function handleFullNameStep(ctx: BotContext): Promise<void> {
  const text = ctx.message?.text;
  if (!text) return;
  if (await save(ctx, text)) await clearFlow(ctx);
}
