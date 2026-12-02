import {
  baseEntries,
  buildCatalog,
  customEntry,
  entriesOf,
  isCustomCode,
  lookup,
  MAX_CUSTOM_ITEMS,
  validateCatalogName,
  type Catalog,
  type CatalogEntry,
  type CatalogKind,
  type CatalogNameError,
} from "../../domain/catalog";
import { err, ok, type Result } from "../../domain/result";
import type { CatalogRepo } from "../ports";

/** Per-user categories and payment methods (Decisiones 2026-12-02). */

export async function loadCatalog(repo: CatalogRepo, userId: number): Promise<Catalog> {
  const [custom, hidden] = await Promise.all([repo.listCustom(userId), repo.listHidden(userId)]);
  return buildCatalog(custom, hidden);
}

export type AddItemError = CatalogNameError | { kind: "limit" };

export async function addCatalogItem(
  repo: CatalogRepo,
  userId: number,
  kind: CatalogKind,
  rawName: string,
): Promise<Result<CatalogEntry, AddItemError>> {
  const [custom, hidden] = await Promise.all([repo.listCustom(userId), repo.listHidden(userId)]);
  const name = validateCatalogName(rawName, kind, buildCatalog(custom, hidden));
  if (!name.ok) return name;
  if (custom.filter((c) => c.kind === kind).length >= MAX_CUSTOM_ITEMS) {
    return err({ kind: "limit" });
  }
  const item = await repo.addCustom(userId, kind, name.value);
  // A concurrent insert of the same name loses the race; report it as a duplicate.
  if (!item) return err({ kind: "duplicate", existing: name.value, hidden: false });
  return ok(customEntry(kind, item.id, item.name));
}

export type ChangeItemError =
  | { kind: "not_found"; input: string; suggestions: CatalogEntry[] }
  | { kind: "ambiguous"; input: string; candidates: CatalogEntry[] }
  /** `ocultar` on an own item (use `borrar`). */
  | { kind: "is_custom"; name: string }
  /** `borrar` on a base item (use `ocultar`). */
  | { kind: "is_base"; name: string }
  /** `mostrar` on an item that is already visible. */
  | { kind: "not_hidden"; name: string }
  | { kind: "last_item"; name: string };

function find(
  entries: readonly CatalogEntry[],
  raw: string,
): Result<CatalogEntry, ChangeItemError> {
  const r = lookup(entries, raw);
  if (r.ok) return r;
  return r.error.kind === "ambiguous"
    ? err(r.error)
    : err({ kind: "not_found", input: r.error.input, suggestions: r.error.suggestions });
}

export async function hideCatalogItem(
  repo: CatalogRepo,
  userId: number,
  kind: CatalogKind,
  raw: string,
): Promise<Result<CatalogEntry, ChangeItemError>> {
  const visible = entriesOf(await loadCatalog(repo, userId), kind);
  const found = find(visible, raw);
  if (!found.ok) return found;
  const entry = found.value;
  if (isCustomCode(entry.code)) return err({ kind: "is_custom", name: entry.name });
  if (visible.length <= 1) return err({ kind: "last_item", name: entry.name });
  await repo.setHidden(userId, entry.code, true);
  return ok(entry);
}

export async function showCatalogItem(
  repo: CatalogRepo,
  userId: number,
  kind: CatalogKind,
  raw: string,
): Promise<Result<CatalogEntry, ChangeItemError>> {
  const hidden = await repo.listHidden(userId);
  const base = baseEntries(kind);
  const found = find(
    base.filter((e) => hidden.includes(e.code)),
    raw,
  );
  if (!found.ok) {
    const visible = lookup(entriesOf(await loadCatalog(repo, userId), kind), raw);
    return visible.ok ? err({ kind: "not_hidden", name: visible.value.name }) : found;
  }
  await repo.setHidden(userId, found.value.code, false);
  return ok(found.value);
}

export async function removeCatalogItem(
  repo: CatalogRepo,
  userId: number,
  kind: CatalogKind,
  raw: string,
): Promise<Result<CatalogEntry, ChangeItemError>> {
  const visible = entriesOf(await loadCatalog(repo, userId), kind);
  const found = find(visible, raw);
  if (!found.ok) return found;
  const entry = found.value;
  if (!isCustomCode(entry.code)) return err({ kind: "is_base", name: entry.name });
  if (visible.length <= 1) return err({ kind: "last_item", name: entry.name });
  await repo.deleteCustom(userId, Number(entry.code.slice(2)));
  return ok(entry);
}
