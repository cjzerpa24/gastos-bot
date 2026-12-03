import {
  addCatalogItem,
  hideCatalogItem,
  removeCatalogItem,
  showCatalogItem,
  type AddItemError,
  type ChangeItemError,
} from "../../app/catalog/user-catalog";
import {
  baseEntries,
  CATALOG_NAME_MAX,
  CATALOG_NAME_MIN,
  entriesOf,
  isCustomCode,
  MAX_CUSTOM_ITEMS,
  normalize,
  type CatalogEntry,
  type CatalogKind,
} from "../../domain/catalog";
import { userCatalog, type BotContext } from "../context";
import { commandArgs } from "./expenses";

/** `/categorias` and `/metodos`: list, add own items, hide/show base items, delete own items. */

interface Words {
  title: string;
  cmd: string;
  /** "la categoría" / "el método" */
  the: string;
  plural: string;
  /** Object pronoun: "la" / "lo". */
  it: "la" | "lo";
  hidden: string;
  own: string;
  ownPlural: string;
  one: string;
  example: string;
  exampleBase: string;
}

const WORDS: Record<CatalogKind, Words> = {
  category: {
    title: "🗂 Tus categorías",
    cmd: "/categorias",
    the: "la categoría",
    plural: "categorías",
    it: "la",
    hidden: "oculta",
    own: "tuya",
    ownPlural: "tuyas",
    one: "una categoría",
    example: "Mascotas",
    exampleBase: "Viajes",
  },
  method: {
    title: "💳 Tus métodos de pago",
    cmd: "/metodos",
    the: "el método",
    plural: "métodos",
    it: "lo",
    hidden: "oculto",
    own: "tuyo",
    ownPlural: "tuyos",
    one: "un método",
    example: "Zelle Personal",
    exampleBase: "Binance",
  },
};

const ACTIONS: Record<string, "add" | "hide" | "show" | "remove"> = {
  agregar: "add",
  add: "add",
  nueva: "add",
  nuevo: "add",
  crear: "add",
  ocultar: "hide",
  hide: "hide",
  mostrar: "show",
  show: "show",
  borrar: "remove",
  eliminar: "remove",
  quitar: "remove",
  delete: "remove",
};

/** `/g` example that uses this category or method word. */
const exampleWith = (kind: CatalogKind, word: string) =>
  kind === "category" ? `/g 10 usd compra ${word} pm` : `/g 10 usd compra comida ${word}`;

function usage(w: Words): string {
  return [
    "Cambia tu lista:",
    `${w.cmd} agregar ${w.example}`,
    `${w.cmd} ocultar ${w.exampleBase} · ${w.cmd} mostrar ${w.exampleBase}`,
    `${w.cmd} borrar ${w.example} (solo ${w.ownPlural === "tuyas" ? "las" : "los"} ${w.ownPlural})`,
  ].join("\n");
}

function listMessage(kind: CatalogKind, visible: readonly CatalogEntry[]): string {
  const w = WORDS[kind];
  const lines = [w.title];
  if (kind === "method" && visible.some((m) => m.code === "m1" || m.code === "m2")) {
    lines.push("• efectivo (USD o Bs. según la moneda)");
  }
  for (const e of visible) {
    const star = isCustomCode(e.code) ? " ⭐" : "";
    lines.push(`• ${e.name}: ${e.aliases.join(", ")}${star}`);
  }
  const hidden = baseEntries(kind).filter((b) => !visible.some((v) => v.code === b.code));
  if (hidden.length) {
    const label = kind === "category" ? "Ocultas" : "Ocultos";
    lines.push(`🙈 ${label}: ${hidden.map((h) => h.name).join(", ")}`);
  }
  if (visible.some((e) => isCustomCode(e.code))) lines.push(`⭐ = ${w.ownPlural}`);
  return `${lines.join("\n")}\n\n${usage(w)}`;
}

function addError(kind: CatalogKind, e: AddItemError, all: readonly CatalogEntry[]): string {
  const w = WORDS[kind];
  const example = `Ejemplo: ${w.cmd} agregar ${w.example}`;
  switch (e.kind) {
    case "length":
      return `❌ El nombre debe tener entre ${String(CATALOG_NAME_MIN)} y ${String(CATALOG_NAME_MAX)} caracteres. ${example}`;
    case "chars":
      return `❌ Usa solo letras, números, espacios y . , / ( ) & + ' - en el nombre. ${example}`;
    case "limit":
      return `❌ Llegaste al máximo de ${String(MAX_CUSTOM_ITEMS)} ${w.plural} ${w.ownPlural}. Borra alguna con ${w.cmd} borrar <nombre>.`;
    case "duplicate": {
      if (e.hidden) {
        return `❌ “${e.existing}” está ${w.hidden}. Vuelve a mostrar${w.it} con ${w.cmd} mostrar ${e.existing}`;
      }
      const alias = all.find((x) => x.name === e.existing)?.aliases[0];
      return `❌ Ya existe ${w.the} “${e.existing}”.${alias ? ` Ejemplo: ${exampleWith(kind, alias)}` : ""}`;
    }
  }
}

function changeError(w: Words, e: ChangeItemError): string {
  switch (e.kind) {
    case "not_found": {
      const hint = e.suggestions.length
        ? `¿Quisiste decir ${e.suggestions.map((s) => s.name).join(" o ")}?`
        : `Mira la lista con ${w.cmd}`;
      return `❌ No encontré ${w.the} “${e.input}”. ${hint}`;
    }
    case "ambiguous":
      return `“${e.input}” puede ser ${e.candidates.map((c) => c.name).join(", ")}. Escribe un poco más.`;
    case "is_custom":
      return `“${e.name}” es ${w.own}: para quitar${w.it} usa ${w.cmd} borrar ${e.name}`;
    case "is_base":
      return `“${e.name}” es de la lista base y no se puede borrar. Puedes ocultar${w.it}: ${w.cmd} ocultar ${e.name}`;
    case "not_hidden":
      return `“${e.name}” ya está visible.`;
    case "last_item":
      return `❌ Debe quedar al menos ${w.one} visible.`;
  }
}

async function catalogCommand(ctx: BotContext, kind: CatalogKind): Promise<void> {
  const session = ctx.app.session;
  if (!session) return;
  const w = WORDS[kind];
  const args = commandArgs(ctx);
  if (!args) {
    await ctx.reply(listMessage(kind, entriesOf(await userCatalog(ctx), kind)));
    return;
  }
  const [first = "", ...rest] = args.split(/\s+/);
  const action = ACTIONS[normalize(first)];
  const name = rest.join(" ").replace(/^[#@]/, "").trim();
  if (!action) {
    await ctx.reply(usage(w));
    return;
  }
  if (!name) {
    const example = action === "add" || action === "remove" ? w.example : w.exampleBase;
    await ctx.reply(`❌ Falta el nombre. Ejemplo: ${w.cmd} ${first.toLowerCase()} ${example}`);
    return;
  }

  const repo = ctx.app.deps.catalog;
  const userId = session.userId;
  if (action === "add") {
    const r = await addCatalogItem(repo, userId, kind, name);
    if (!r.ok) {
      const all = [...baseEntries(kind), ...entriesOf(await userCatalog(ctx), kind)];
      await ctx.reply(addError(kind, r.error, all));
      return;
    }
    await ctx.reply(
      `✅ Agregué ${w.the} “${r.value.name}”. Ejemplo: ${exampleWith(kind, r.value.aliases[0] ?? "")}`,
    );
    return;
  }

  const run = { hide: hideCatalogItem, show: showCatalogItem, remove: removeCatalogItem }[action];
  const r = await run(repo, userId, kind, name);
  if (!r.ok) {
    await ctx.reply(changeError(w, r.error));
    return;
  }
  const n = r.value.name;
  const done = {
    hide: `🙈 Oculté “${n}”: ya no aparece en los botones ni se acepta en /g.\nPara volver a usar${w.it}: ${w.cmd} mostrar ${n}`,
    show: `👀 “${n}” vuelve a estar disponible.`,
    remove: `🗑 Borré “${n}”. Los gastos que ya ${w.it} usan ${w.it} conservan.`,
  }[action];
  await ctx.reply(done);
}

export const categoriesCommand = (ctx: BotContext) => catalogCommand(ctx, "category");
export const methodsCommand = (ctx: BotContext) => catalogCommand(ctx, "method");
