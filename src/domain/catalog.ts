import type { Currency } from "./money";
import { err, ok, type Result } from "./result";

/** Catalogs identical to the user's Excel template (PLAN §4). */

export interface CatalogEntry {
  /** Short stable code for callback_data (never reorder or reuse codes). */
  code: string;
  name: string;
  aliases: readonly string[];
}

export const CATEGORIES: readonly CatalogEntry[] = [
  { code: "c1", name: "Vivienda", aliases: ["vivienda", "casa", "alquiler", "condominio"] },
  {
    code: "c2",
    name: "Servicios (luz, agua, internet)",
    aliases: ["servicios", "luz", "agua", "internet", "gas", "telefono"],
  },
  { code: "c3", name: "Alimentación", aliases: ["alimentacion", "comida", "mercado", "super"] },
  {
    code: "c4",
    name: "Transporte / Vehículo",
    aliases: ["transporte", "carro", "gasolina", "taxi", "vehiculo"],
  },
  { code: "c5", name: "Salud", aliases: ["salud", "farmacia", "medico"] },
  { code: "c6", name: "Educación", aliases: ["educacion", "cursos", "libros"] },
  { code: "c7", name: "Ropa y cuidado personal", aliases: ["ropa", "personal"] },
  { code: "c8", name: "Tecnología / Trabajo", aliases: ["tecnologia", "trabajo", "tech"] },
  { code: "c9", name: "Entretenimiento", aliases: ["entretenimiento", "ocio", "salidas"] },
  { code: "c10", name: "Viajes", aliases: ["viajes", "viaje"] },
  { code: "c11", name: "Deudas / Préstamos", aliases: ["deudas", "prestamo"] },
  { code: "c12", name: "Comisiones bancarias", aliases: ["comisiones", "banco"] },
  { code: "c13", name: "Regalos / Donaciones", aliases: ["regalos", "donacion"] },
  { code: "c14", name: "Otros", aliases: ["otros"] },
];

export const PAYMENT_METHODS: readonly CatalogEntry[] = [
  { code: "m1", name: "Efectivo USD", aliases: ["efectivousd", "cash"] },
  { code: "m2", name: "Efectivo VES", aliases: ["efectivobs", "efectivoves"] },
  { code: "m3", name: "Pago Móvil", aliases: ["pm", "pagomovil"] },
  { code: "m4", name: "Transferencia VES", aliases: ["transf", "transferencia"] },
  { code: "m5", name: "Tarjeta de débito", aliases: ["debito", "td"] },
  { code: "m6", name: "Tarjeta de crédito", aliases: ["credito", "tdc"] },
  { code: "m7", name: "Zelle", aliases: ["zelle"] },
  { code: "m8", name: "Binance / USDT", aliases: ["binance", "usdt"] },
  { code: "m9", name: "Transferencia internacional", aliases: ["wire", "intl"] },
  { code: "m10", name: "Otro", aliases: ["otro"] },
];

export const STATUSES = ["Pagado", "Pendiente", "Parcial", "Anulado"] as const;
export type Status = (typeof STATUSES)[number];

const STATUS_ENTRIES: readonly CatalogEntry[] = STATUSES.map((s, i) => ({
  code: `s${i + 1}`,
  name: s,
  aliases: [s.toLowerCase()],
}));

/** Lowercase, without accents/diacritics and surrounding spaces. */
export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export type LookupError =
  | { kind: "unknown"; input: string; suggestions: CatalogEntry[] }
  | { kind: "ambiguous"; input: string; candidates: CatalogEntry[] };

/** Exact alias, or a prefix that matches a single entry (PLAN §4). */
export function lookup(
  entries: readonly CatalogEntry[],
  raw: string,
): Result<CatalogEntry, LookupError> {
  const q = normalize(raw);
  if (q === "") return err({ kind: "unknown", input: raw, suggestions: [] });
  const exact = entries.find((e) => e.aliases.includes(q) || normalize(e.name) === q);
  if (exact) return ok(exact);
  const prefixed = entries.filter((e) => e.aliases.some((a) => a.startsWith(q)));
  if (prefixed.length === 1 && prefixed[0]) return ok(prefixed[0]);
  if (prefixed.length > 1) return err({ kind: "ambiguous", input: raw, candidates: prefixed });
  return err({ kind: "unknown", input: raw, suggestions: suggest(entries, q) });
}

// ---------- per-user catalog (base items minus hidden ones, plus the user's own items)

export type CatalogKind = "category" | "method";

export interface Catalog {
  categories: readonly CatalogEntry[];
  methods: readonly CatalogEntry[];
}

export const BASE_CATALOG: Catalog = { categories: CATEGORIES, methods: PAYMENT_METHODS };

export interface CustomItem {
  id: number;
  kind: CatalogKind;
  name: string;
}

export const MAX_CUSTOM_ITEMS = 30;
export const CATALOG_NAME_MIN = 2;
export const CATALOG_NAME_MAX = 40;

/** Name without accents, spaces or punctuation: `Gastos médicos` → `gastosmedicos`. */
export function compactName(name: string): string {
  return normalize(name).replace(/[^a-z0-9]/g, "");
}

/** Custom items get codes `uc<id>` / `um<id>` so they never collide with base codes. */
export function customEntry(kind: CatalogKind, id: number, name: string): CatalogEntry {
  return { code: `${kind === "category" ? "uc" : "um"}${id}`, name, aliases: [compactName(name)] };
}

export const isCustomCode = (code: string) => /^u[cm]\d+$/.test(code);

export function buildCatalog(custom: readonly CustomItem[], hidden: readonly string[]): Catalog {
  const visible = (e: CatalogEntry) => !hidden.includes(e.code);
  const own = (kind: CatalogKind) =>
    custom.filter((c) => c.kind === kind).map((c) => customEntry(kind, c.id, c.name));
  return {
    categories: [...CATEGORIES.filter(visible), ...own("category")],
    methods: [...PAYMENT_METHODS.filter(visible), ...own("method")],
  };
}

export const baseEntries = (kind: CatalogKind) =>
  kind === "category" ? CATEGORIES : PAYMENT_METHODS;
export const entriesOf = (catalog: Catalog, kind: CatalogKind) =>
  kind === "category" ? catalog.categories : catalog.methods;

export type CatalogNameError =
  { kind: "length" } | { kind: "chars" } | { kind: "duplicate"; existing: string; hidden: boolean };

/**
 * Validates a new custom item name: 2–40 chars, letters/digits/spaces and `. , / ( ) & + ' -`,
 * and no clash (by name or alias, ignoring accents/spaces) with the user's items or any base
 * item, hidden ones included (those should be shown again instead).
 */
export function validateCatalogName(
  raw: string,
  kind: CatalogKind,
  catalog: Catalog,
): Result<string, CatalogNameError> {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < CATALOG_NAME_MIN || name.length > CATALOG_NAME_MAX) {
    return err({ kind: "length" });
  }
  if (!/^[\p{L}\p{N} .,/()&+'-]+$/u.test(name) || !/\p{L}/u.test(name)) {
    return err({ kind: "chars" });
  }
  const key = compactName(name);
  const keys = (e: CatalogEntry) => [compactName(e.name), ...e.aliases];
  if (kind === "method" && key === "efectivo") {
    return err({ kind: "duplicate", existing: "@efectivo", hidden: false });
  }
  const current = entriesOf(catalog, kind);
  const clash = [...current, ...baseEntries(kind)].find((e) => keys(e).includes(key));
  if (clash) {
    const hidden = !current.some((e) => e.code === clash.code);
    return err({ kind: "duplicate", existing: clash.name, hidden });
  }
  return ok(name);
}

export function findCategory(raw: string, catalog: Catalog = BASE_CATALOG) {
  return lookup(catalog.categories, raw);
}

/** `@efectivo` resolves to Efectivo USD or Efectivo VES depending on the currency. */
export function findPaymentMethod(
  raw: string,
  currency: Currency,
  catalog: Catalog = BASE_CATALOG,
) {
  if (normalize(raw) === "efectivo") {
    const code = currency === "USD" ? "m1" : "m2";
    const entry = catalog.methods.find((m) => m.code === code);
    if (entry) return ok(entry);
  }
  return lookup(catalog.methods, raw);
}

export function findStatus(raw: string): Result<Status, LookupError> {
  const r = lookup(STATUS_ENTRIES, raw);
  return r.ok ? ok(r.value.name as Status) : r;
}

export function byCode(entries: readonly CatalogEntry[], code: string): CatalogEntry | undefined {
  return entries.find((e) => e.code === code);
}

export function byName(entries: readonly CatalogEntry[], name: string): CatalogEntry | undefined {
  return entries.find((e) => e.name === name);
}

export function statusCode(s: Status): string {
  return `s${STATUSES.indexOf(s) + 1}`;
}

export function statusByCode(code: string): Status | undefined {
  const i = Number(code.slice(1)) - 1;
  return code.startsWith("s") ? STATUSES[i] : undefined;
}

/** Levenshtein distance (small strings only). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/** Entries with an alias within Levenshtein distance ≤ 2, closest first (max 3). */
export function suggest(entries: readonly CatalogEntry[], raw: string): CatalogEntry[] {
  const q = normalize(raw);
  return entries
    .map((e) => ({ e, d: Math.min(...e.aliases.map((a) => levenshtein(q, a))) }))
    .filter((x) => x.d <= 2)
    .sort((x, y) => x.d - y.d)
    .slice(0, 3)
    .map((x) => x.e);
}
