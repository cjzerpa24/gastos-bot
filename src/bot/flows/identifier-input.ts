import { normalizePhone, parseIdentifier, type Identifier } from "../../domain/credentials";
import type { BotContext } from "../context";
import { msg } from "../format";

export type IdentifierInput = { identifier: Identifier; phoneVerified: boolean };

/**
 * Reads an email/phone from text, or a phone from a shared contact. A contact is accepted
 * (and marked verified) only if it belongs to the sender. Replies with an error and returns
 * null when the input is not valid.
 */
export async function readIdentifier(ctx: BotContext): Promise<IdentifierInput | null> {
  const contact = ctx.message?.contact;
  if (contact) {
    if (contact.user_id !== ctx.from?.id) {
      await ctx.reply(msg.contactNotYours);
      return null;
    }
    const phone = normalizePhone(contact.phone_number, { assumeInternational: true });
    if (!phone.ok) {
      await ctx.reply(msg.invalidPhone);
      return null;
    }
    return { identifier: { kind: "phone", value: phone.value }, phoneVerified: true };
  }
  const text = ctx.message?.text ?? "";
  const parsed = parseIdentifier(text);
  if (!parsed.ok) {
    await ctx.reply(parsed.error === "invalid_email" ? msg.invalidEmail : msg.invalidPhone);
    return null;
  }
  return { identifier: parsed.value, phoneVerified: false };
}

export function isIdentifier(v: unknown): v is Identifier {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return (o.kind === "email" || o.kind === "phone") && typeof o.value === "string";
}
