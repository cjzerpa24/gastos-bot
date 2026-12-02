import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  addCatalogItem,
  hideCatalogItem,
  loadCatalog,
  removeCatalogItem,
  showCatalogItem,
} from "../../src/app/catalog/user-catalog";
import { MAX_CUSTOM_ITEMS, PAYMENT_METHODS } from "../../src/domain/catalog";
import { D1CatalogRepo } from "../../src/infra/d1/catalog-repo";
import { insertUser } from "../helpers";

const repo = new D1CatalogRepo(env.DB);
const names = (xs: readonly { name: string }[]) => xs.map((x) => x.name);

describe("user catalog use cases", () => {
  it("adds own items, per kind and per user", async () => {
    const a = await insertUser();
    const b = await insertUser();
    const added = await addCatalogItem(repo, a.id, "category", " Mascotas ");
    expect(added).toMatchObject({ ok: true, value: { name: "Mascotas" } });
    expect(added.ok && added.value.code).toMatch(/^uc\d+$/);
    expect(await addCatalogItem(repo, a.id, "method", "Kontigo")).toMatchObject({ ok: true });

    const ca = await loadCatalog(repo, a.id);
    expect(names(ca.categories)).toContain("Mascotas");
    expect(names(ca.methods)).toContain("Kontigo");
    expect(names(ca.methods)).not.toContain("Mascotas");
    const cb = await loadCatalog(repo, b.id);
    expect(names(cb.categories)).not.toContain("Mascotas");
  });

  it("rejects invalid names, duplicates and going over the limit", async () => {
    const u = await insertUser();
    expect(await addCatalogItem(repo, u.id, "category", "#x")).toMatchObject({
      ok: false,
      error: { kind: "chars" },
    });
    await addCatalogItem(repo, u.id, "category", "Mascotas");
    expect(await addCatalogItem(repo, u.id, "category", "MASCOTAS")).toMatchObject({
      ok: false,
      error: { kind: "duplicate", existing: "Mascotas" },
    });
    for (let i = 1; i < MAX_CUSTOM_ITEMS; i++) {
      expect((await addCatalogItem(repo, u.id, "method", `Metodo ${String(i)}`)).ok).toBe(true);
    }
    expect((await addCatalogItem(repo, u.id, "method", "Metodo final")).ok).toBe(true);
    expect(await addCatalogItem(repo, u.id, "method", "Uno mas")).toEqual({
      ok: false,
      error: { kind: "limit" },
    });
  });

  it("hides and shows base items", async () => {
    const u = await insertUser();
    expect(await hideCatalogItem(repo, u.id, "category", "viajes")).toMatchObject({
      ok: true,
      value: { code: "c10", name: "Viajes" },
    });
    expect(names((await loadCatalog(repo, u.id)).categories)).not.toContain("Viajes");
    expect(await hideCatalogItem(repo, u.id, "category", "viajes")).toMatchObject({
      ok: false,
      error: { kind: "not_found" },
    });
    expect(await showCatalogItem(repo, u.id, "category", "Viajes")).toMatchObject({
      ok: true,
      value: { code: "c10" },
    });
    expect(names((await loadCatalog(repo, u.id)).categories)).toContain("Viajes");
    expect(await showCatalogItem(repo, u.id, "category", "viajes")).toMatchObject({
      ok: false,
      error: { kind: "not_hidden", name: "Viajes" },
    });
  });

  it("only removes own items and only hides base ones", async () => {
    const u = await insertUser();
    await addCatalogItem(repo, u.id, "category", "Mascotas");
    expect(await hideCatalogItem(repo, u.id, "category", "mascotas")).toMatchObject({
      ok: false,
      error: { kind: "is_custom", name: "Mascotas" },
    });
    expect(await removeCatalogItem(repo, u.id, "category", "viajes")).toMatchObject({
      ok: false,
      error: { kind: "is_base", name: "Viajes" },
    });
    expect(await removeCatalogItem(repo, u.id, "category", "masc")).toMatchObject({
      ok: true,
      value: { name: "Mascotas" },
    });
    expect(names((await loadCatalog(repo, u.id)).categories)).not.toContain("Mascotas");
    expect(await removeCatalogItem(repo, u.id, "category", "zzzz")).toMatchObject({
      ok: false,
      error: { kind: "not_found" },
    });
  });

  it("never hides the last visible item and reports ambiguous names", async () => {
    const u = await insertUser();
    for (const m of PAYMENT_METHODS.slice(0, -1)) {
      expect((await hideCatalogItem(repo, u.id, "method", m.name)).ok).toBe(true);
    }
    expect(await hideCatalogItem(repo, u.id, "method", "otro")).toMatchObject({
      ok: false,
      error: { kind: "last_item" },
    });
    await showCatalogItem(repo, u.id, "method", "Efectivo USD");
    await showCatalogItem(repo, u.id, "method", "Efectivo VES");
    expect(await hideCatalogItem(repo, u.id, "method", "efectivo")).toMatchObject({
      ok: false,
      error: { kind: "ambiguous" },
    });
  });

  it("users cannot remove another user's items", async () => {
    const a = await insertUser();
    const b = await insertUser();
    const added = await addCatalogItem(repo, a.id, "category", "Mascotas");
    if (!added.ok) throw new Error("setup");
    expect(await repo.deleteCustom(b.id, Number(added.value.code.slice(2)))).toBe(false);
    expect(names((await loadCatalog(repo, a.id)).categories)).toContain("Mascotas");
  });
});
