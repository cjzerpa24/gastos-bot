/** SQLite `datetime('now')` format in UTC: `YYYY-MM-DD HH:MM:SS`. */
export function toSqlTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

export function fromSqlTime(s: string): Date {
  return new Date(`${s.replace(" ", "T")}Z`);
}
