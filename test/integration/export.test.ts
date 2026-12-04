import { env } from "cloudflare:workers";
import { InputFile } from "grammy";
import { describe, expect, it } from "vitest";
import { buildCsv, csvCell, exportMonthCsv } from "../../src/app/expenses/export-csv";
import { D1ExpensesRepo } from "../../src/infra/d1/expenses-repo";
import { makeHarness, registerViaBot } from "../bot-harness";
import { expense, insertUser, nextTgId } from "../helpers";

const expenses = new D1ExpensesRepo(env.DB);

describe("CSV", () => {
  it("escapes quotes, commas, newlines and formulas", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("-5")).toBe("'-5");
  });

  it("builds the file with BOM, header and ISO/dot formatting", async () => {
    const u = await insertUser();
    await expenses.create(expense(u.id, { spentOn: "2026-11-05", note: "factura, nov" }));
    await expenses.create(
      expense(u.id, {
        spentOn: "2026-11-06",
        currency: "VES",
        amountCents: 1_200_000,
        amountUsdCents: 3934,
        amountVesCents: 1_200_000,
        rateMilli: 305_500,
        rateSource: "bcv",
        description: "Internet",
        recurringId: 7,
      }),
    );
    await expenses.create(expense(u.id, { spentOn: "2026-12-01" }));
    const r = await exportMonthCsv({ expenses }, u.id, "2026-11");
    expect(r.filename).toBe("gastos-2026-11.csv");
    expect(r.count).toBe(2);
    expect([...r.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(r.bytes); // strips the BOM
    const lines = text.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "Fecha,Descripción,Categoría,Moneda de pago,Monto pagado,Tasa (VES por USD),Monto USD,Monto VES,Método de pago,Estado,Observación,Fuente tasa,Recurrente",
    );
    expect(lines[1]).toBe(
      '2026-11-05,almuerzo,Alimentación,USD,25.00,305.000,25.00,7625.00,Efectivo USD,Pagado,"factura, nov",Anterior,',
    );
    expect(lines[2]).toBe(
      "2026-11-06,Internet,Alimentación,VES,12000.00,305.500,39.34,12000.00,Efectivo USD,Pagado,,BCV,Internet",
    );
    expect(buildCsv([]).startsWith("﻿Fecha")).toBe(true);
  });
});

describe("/exportar", () => {
  it("sends a CSV document for the month", async () => {
    const h = makeHarness({ now: () => new Date("2026-12-02T15:00:00Z") });
    const tg = await registerViaBot(h, nextTgId());
    expect((await h.text(tg, "/exportar")).replies[0]).toContain("No hay gastos en diciembre 2026");
    expect((await h.text(tg, "/exportar 2026-13")).replies[0]).toContain("/exportar 2026-11");
    await h.text(tg, "/g 25 usd almuerzo #comida @cash");
    const r = await h.text(tg, "/exportar 2026-12");
    const doc = r.calls.find((c) => c.method === "sendDocument");
    expect(doc?.payload.caption).toBe("📎 1 gastos de diciembre 2026");
    expect(doc?.payload.document).toBeInstanceOf(InputFile);
    expect((doc?.payload.document as InputFile).filename).toBe("gastos-2026-12.csv");
  });
});
