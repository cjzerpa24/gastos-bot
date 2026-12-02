import type { Context } from "grammy";
import type { ActiveSession } from "../app/auth/session";
import type { AppDeps } from "../app/deps";
import type { Conversation } from "../app/ports";

export interface AppState {
  deps: AppDeps;
  /** Active session (already slid forward) or null. */
  session: ActiveSession | null;
  /** Non-expired multi-step flow in progress, if any. */
  conversation: Conversation | null;
}

export type BotContext = Context & { app: AppState };

export const FLOW_TTL_MS = 10 * 60_000;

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
