import { Keyboard } from "grammy";
import { msg } from "./format";

export const sharePhoneKeyboard = () =>
  new Keyboard().requestContact(msg.sharePhoneButton).oneTime().resized();

export const removeKeyboard = { remove_keyboard: true } as const;
