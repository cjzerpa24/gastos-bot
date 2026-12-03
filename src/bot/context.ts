import type { Context } from "grammy";
import { loadCatalog } from "../app/catalog/user-catalog";
import type { ActiveSession } from "../app/auth/session";
import type { AppDeps } from "../app/deps";
import type { Conversation } from "../app/ports";
import { BASE_CATALOG, type Catalog } from "../domain/catalog";

export interface AppState {
  deps: AppDeps;
  /** Active session (already slid forward) or null. */
  session: ActiveSession | null;
  /** Non-expired multi-step flow in progress, if any. */
  conversation: Conversation | null;
  /** The user's catalog, loaded on first use within this update. */
  catalog?: Catalog;
  /** Runs a task after the webhook answered (`ctx.waitUntil`); absent in tests and cron. */
  background?: (task: Promise<unknown>) => void;
}

export type BotContext = Context & { app: AppState };

export const FLOW_TTL_MS = 10 * 60_000;

/** Categories and payment methods of the logged-in user (base lists if there is no session). */
export async function userCatalog(ctx: BotContext): Promise<Catalog> {
  const session = ctx.app.session;
  if (!session) return BASE_CATALOG;
  ctx.app.catalog ??= await loadCatalog(ctx.app.deps.catalog, session.userId);
  return ctx.app.catalog;
}

export async function setFlow(
  ctx: BotContext,
  flow: string,
  step: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  const telegramUserId = ctx.from?.id;
  if (telegramUserId === undefined) return;
  const conversation = {
    telegramUserId,
    flow,
    step,
    data,
    expiresAt: new Date(ctx.app.deps.now().getTime() + FLOW_TTL_MS),
  };
  await ctx.app.deps.conversations.set(conversation);
  ctx.app.conversation = conversation;
}

export async function clearFlow(ctx: BotContext): Promise<void> {
  if (ctx.from) await ctx.app.deps.conversations.delete(ctx.from.id);
  ctx.app.conversation = null;
}

/** Deletes the user's message (used for every message that carries a password). */
export async function deleteIncoming(ctx: BotContext): Promise<void> {
  try {
    await ctx.deleteMessage();
  } catch {
    // Older than 48 h or already deleted: nothing else we can do.
  }
}
