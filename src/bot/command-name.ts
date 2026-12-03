/** `/Login@MyBot args` -> `login`; null when the text is not a command. */
export function commandName(text: string | undefined): string | null {
  const m = /^\/([A-Za-z0-9_]+)(?:@\w+)?(?:\s|$)/.exec(text ?? "");
  return m?.[1] ? m[1].toLowerCase() : null;
}

/** Commands usable without a session (CLAUDE.md, security rule 2). */
export const PUBLIC_COMMANDS: ReadonlySet<string> = new Set([
  "start",
  "ayuda",
  "help",
  "registro",
  "login",
  "recuperar",
  "cancelar",
]);
