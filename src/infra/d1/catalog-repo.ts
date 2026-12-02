import type { CatalogRepo } from "../../app/ports";
import { compactName, type CatalogKind, type CustomItem } from "../../domain/catalog";

interface ItemRow {
  id: number;
  kind: CatalogKind;
  name: string;
}

export class D1CatalogRepo implements CatalogRepo {
  constructor(private readonly db: D1Database) {}

  async listCustom(userId: number): Promise<CustomItem[]> {
    const { results } = await this.db
      .prepare("SELECT id, kind, name FROM custom_catalog_items WHERE user_id = ?1 ORDER BY id")
      .bind(userId)
      .all<ItemRow>();
    return results.map((r) => ({ id: r.id, kind: r.kind, name: r.name }));
  }

  async listHidden(userId: number): Promise<string[]> {
    const { results } = await this.db
      .prepare("SELECT code FROM hidden_catalog_items WHERE user_id = ?1")
      .bind(userId)
      .all<{ code: string }>();
    return results.map((r) => r.code);
  }

  async addCustom(userId: number, kind: CatalogKind, name: string): Promise<CustomItem | null> {
    const row = await this.db
      .prepare(
        `INSERT INTO custom_catalog_items (user_id, kind, name, name_key) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (user_id, kind, name_key) DO NOTHING
         RETURNING id, kind, name`,
      )
      .bind(userId, kind, name, compactName(name))
      .first<ItemRow>();
    return row ? { id: row.id, kind: row.kind, name: row.name } : null;
  }

  async deleteCustom(userId: number, id: number): Promise<boolean> {
    const res = await this.db
      .prepare("DELETE FROM custom_catalog_items WHERE user_id = ?1 AND id = ?2")
      .bind(userId, id)
      .run();
    return res.meta.changes > 0;
  }

  async setHidden(userId: number, code: string, hidden: boolean): Promise<void> {
    await this.db
      .prepare(
        hidden
          ? "INSERT INTO hidden_catalog_items (user_id, code) VALUES (?1, ?2) ON CONFLICT DO NOTHING"
          : "DELETE FROM hidden_catalog_items WHERE user_id = ?1 AND code = ?2",
      )
      .bind(userId, code)
      .run();
  }
}
