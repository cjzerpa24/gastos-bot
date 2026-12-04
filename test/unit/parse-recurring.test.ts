import { describe, expect, it } from "vitest";
import { BASE_CATALOG, buildCatalog } from "../../src/domain/catalog";
import {
  parseDayMonth,
  parseDayOfMonth,
  parseRecurring,
  parseValidityDate,
  parseWeekday,
  recurringToLine,
} from "../../src/domain/parse-recurring";

// 2026-12-04 10:00 in Caracas (a Friday).
const NOW = new Date("2026-12-04T14:00:00Z");
const parse = (s: string) => parseRecurring(s, NOW, BASE_CATALOG);

describe("parseRecurring", () => {
  it("reads the examples in the README and /ayuda (9.2.12)", () => {
    for (const line of [
      "20 usd internet zelle mensual dia=5",
      "300 usd renta vivienda zelle mensual dia=ultimo auto aviso=2",
      "variable bs corpoelec luz pm mensual dia=10 hasta=31/12/2027",
      "15,99 usd netflix entretenimiento tdc mensual",
      "25 usd gimnasio salud zelle semanal dia=lunes",
      "120 usd seguro salud zelle anual fecha=15/03",
      "50 usd ahorro otros zelle quincenal",
    ]) {
      expect(parse(line).ok, line).toBe(true);
    }
    expect(parse("variable bs corpoelec luz pm mensual dia=10 hasta=31/12/2027")).toMatchObject({
      ok: true,
      value: { description: "corpoelec", amountCents: null, currency: "VES", endDate: "2027-12-31" },
    });
  });

  it("reads the PLAN example", () => {
    expect(parse("20 usd internet zelle mensual dia=5")).toEqual({
      ok: true,
      value: {
        description: "internet",
        category: "Servicios (luz, agua, internet)",
        paymentMethod: "Zelle",
        currency: "USD",
        amountCents: 2000,
        frequency: "monthly",
        dayOfMonth: 5,
        secondDayOfMonth: null,
        weekday: null,
        monthOfYear: null,
        mode: "confirm",
        remindDaysBefore: 0,
        startDate: "2026-12-04",
        endDate: null,
      },
    });
  });

  it("reads every extra token", () => {
    const r = parse(
      "150 usd Alquiler apto #vivienda @zelle mensual dia=ultimo auto aviso=2 desde=01/01 hasta=31/12/2027",
    );
    expect(r.ok && r.value).toMatchObject({
      description: "Alquiler apto",
      category: "Vivienda",
      dayOfMonth: 0,
      mode: "auto",
      remindDaysBefore: 2,
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
  });

  it("semimonthly defaults to 15 and último, and sorts the days", () => {
    expect(parse("10 usd Ahorro otros zelle quincenal")).toMatchObject({
      value: { frequency: "semimonthly", dayOfMonth: 15, secondDayOfMonth: 0 },
    });
    expect(parse("10 usd Ahorro otros zelle quincenal dias=ultimo,15")).toMatchObject({
      value: { dayOfMonth: 15, secondDayOfMonth: 0 },
    });
    expect(parse("10 usd Ahorro otros zelle quincenal dias=20,5")).toMatchObject({
      value: { dayOfMonth: 5, secondDayOfMonth: 20 },
    });
  });

  it("weekly and yearly days, with defaults from the start date", () => {
    expect(parse("5 usd Lavado carro cash semanal dia=miércoles")).toMatchObject({
      value: { frequency: "weekly", weekday: 3 },
    });
    expect(parse("5 usd Lavado carro cash semanal")).toMatchObject({ value: { weekday: 5 } });
    expect(parse("80 usd Dominio tech tdc anual fecha=29/02")).toMatchObject({
      value: { frequency: "yearly", dayOfMonth: 29, monthOfYear: 2 },
    });
    expect(parse("80 usd Dominio tech tdc anual")).toMatchObject({
      value: { dayOfMonth: 4, monthOfYear: 12 },
    });
    expect(parse("20 usd internet zelle mensual")).toMatchObject({ value: { dayOfMonth: 4 } });
  });

  it("variable amount, in bolívares", () => {
    expect(parse("variable bs Luz servicios pm mensual dia=10")).toMatchObject({
      value: {
        amountCents: null,
        currency: "VES",
        description: "Luz",
        paymentMethod: "Pago Móvil",
      },
    });
    expect(parse("variable bs Luz servicios pm mensual auto")).toEqual({
      ok: false,
      error: { kind: "auto_variable" },
    });
  });

  it("rejects what does not fit", () => {
    const e = (s: string) => {
      const r = parse(s);
      return r.ok ? null : r.error.kind;
    };
    expect(e("20 usd internet zelle")).toBe("missing_frequency");
    expect(e("20 usd internet zelle mensual semanal")).toBe("duplicate_frequency");
    expect(e("20 usd internet zelle mensual dia=32")).toBe("day");
    expect(e("20 usd internet zelle mensual dias=1,15")).toBe("day");
    expect(e("20 usd internet zelle quincenal dias=15,15")).toBe("day");
    expect(e("20 usd internet zelle semanal dia=juernes")).toBe("day");
    expect(e("20 usd internet zelle anual fecha=31/02")).toBe("day");
    expect(e("20 usd internet zelle mensual aviso=8")).toBe("remind");
    expect(e("20 usd internet zelle mensual desde=32/01")).toBe("start_date");
    expect(e("20 usd internet zelle mensual desde=01/03/2027 hasta=01/02/2027")).toBe("end_date");
    expect(e("20 usd internet zelle mensual d=ayer")).toBe("unsupported");
    expect(e("20 usd internet zelle mensual t=300")).toBe("unsupported");
    expect(e("20 usd internet zelle mensual !pendiente")).toBe("unsupported");
    expect(e("20 usd internet mensual")).toBe("missing_method");
    expect(e("20 internet zelle mensual")).toBe("missing_currency");
  });

  it("uses the user's own catalog", () => {
    const catalog = buildCatalog([{ id: 7, kind: "category", name: "Mascotas" }], []);
    const r = parseRecurring("30 usd Comida perro #mascotas zelle mensual dia=1", NOW, catalog);
    expect(r.ok && r.value.category).toBe("Mascotas");
  });

  it("recurringToLine is read back to the same template", () => {
    const lines = [
      "150 usd Alquiler apto #vivienda @zelle mensual dia=ultimo auto aviso=2 desde=01/01 hasta=31/12/2027",
      "variable bs Luz #servicios @pm quincenal dias=1,ultimo",
      "5 usd Lavado #carro @cash semanal dia=sabado",
      "80 usd Dominio internet #tech @tdc anual fecha=29/02",
    ];
    for (const line of lines) {
      const a = parse(line);
      if (!a.ok) throw new Error(line);
      const text = recurringToLine(a.value, BASE_CATALOG);
      expect(parse(text)).toEqual(a);
    }
  });
});

describe("recurring token helpers", () => {
  it("days, weekdays and dates", () => {
    expect(parseDayOfMonth("Último")).toBe(0);
    expect(parseDayOfMonth("0")).toBeNull();
    expect(parseWeekday("SAB")).toBe(6);
    expect(parseWeekday("m")).toBeNull();
    expect(parseDayMonth("31/04")).toBeNull();
    expect(parseValidityDate("hoy", "2026-12-04")).toBe("2026-12-04");
    expect(parseValidityDate("01/12", "2026-12-04")).toBe("2027-12-01");
    expect(parseValidityDate("2027-02-29", "2026-12-04")).toBeNull();
    expect(parseValidityDate("29/02", "2026-12-04")).toBeNull();
  });
});
