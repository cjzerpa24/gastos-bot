/**
 * Wraps a D1 binding to count the statements prepared through it. The scheduled
 * handler uses it to stay under the free plan's 50 queries per invocation
 * (CLAUDE.md, Reglas de operación 2). Statements sent in a `batch` were prepared
 * one by one, so each counts.
 */
export function countQueries(db: D1Database): { db: D1Database; count: () => number } {
  let n = 0;
  const wrapped = new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (sql: string) => {
          n++;
          return target.prepare(sql);
        };
      }
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { db: wrapped, count: () => n };
}
