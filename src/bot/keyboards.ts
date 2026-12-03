import { InlineKeyboard, Keyboard } from "grammy";
import type { CatalogEntry } from "../domain/catalog";
import { msg } from "./format";

export const sharePhoneKeyboard = () =>
  new Keyboard().requestContact(msg.sharePhoneButton).oneTime().resized();

export const removeKeyboard = { remove_keyboard: true } as const;

export const skipFullNameKeyboard = () =>
  new Keyboard().text(msg.skipFullNameButton).oneTime().resized();

/**
 * callback_data codes (all well under Telegram's 64-byte limit):
 *   dc:<code> / dm:<code>  pick category / method for the draft
 *   dca / dma              show every category / method
 *   dx                     discard the draft
 *   u:<id> / p:<id>        undo / mark pending (confirmation buttons)
 *   del:<id> / delno       confirm / cancel /borrar
 */
export const CB = {
  draftCategory: (code: string) => `dc:${code}`,
  draftMethod: (code: string) => `dm:${code}`,
  allCategories: "dca",
  allMethods: "dma",
  discardDraft: "dx",
  undo: (id: number) => `u:${id}`,
  pending: (id: number) => `p:${id}`,
  delete: (id: number) => `del:${id}`,
  deleteNo: "delno",
} as const;

function grid(
  entries: readonly CatalogEntry[],
  data: (code: string) => string,
  showAll: string | null,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  entries.forEach((e, i) => {
    kb.text(e.name, data(e.code));
    if (i % 2 === 1) kb.row();
  });
  if (entries.length % 2 === 1) kb.row();
  if (showAll) kb.text("📋 Ver todas", showAll);
  kb.text("❌ Cancelar", CB.discardDraft);
  return kb;
}

export const categoryKeyboard = (entries: readonly CatalogEntry[], partial: boolean) =>
  grid(entries, CB.draftCategory, partial ? CB.allCategories : null);

export const methodKeyboard = (entries: readonly CatalogEntry[], partial: boolean) =>
  grid(entries, CB.draftMethod, partial ? CB.allMethods : null);

export function confirmationKeyboard(id: number, canMarkPending: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text("↩️ Deshacer", CB.undo(id));
  if (canMarkPending) kb.text("⏳ Pendiente", CB.pending(id));
  return kb;
}

export const deleteConfirmKeyboard = (id: number) =>
  new InlineKeyboard().text("🗑 Sí, borrar", CB.delete(id)).text("Cancelar", CB.deleteNo);
