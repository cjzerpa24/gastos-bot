// Gastos Mini App — vanilla JS, no dependencies.
// Money arrives in integer cents; rates in milli (VES per USD × 1000).
"use strict";

(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const initData = tg ? tg.initData : "";
  if (tg) {
    document.documentElement.dataset.tg = "1";
    tg.ready();
    tg.expand();
  }

  const $ = (sel) => document.querySelector(sel);
  const form = $("#expense-form");
  const banner = $("#banner");
  let catalog = null;

  // ---------- formatting (mirrors src/domain/money.ts)
  const group = (s, sep) => s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  function split(c) {
    const a = Math.abs(Math.trunc(c));
    return {
      sign: c < 0 ? "-" : "",
      int: String(Math.floor(a / 100)),
      dec: String(a % 100).padStart(2, "0"),
    };
  }
  const fmtUsd = (c) => {
    const p = split(c);
    return `${p.sign}$${group(p.int, ",")}.${p.dec}`;
  };
  const fmtVes = (c) => {
    const p = split(c);
    return `${p.sign}Bs. ${group(p.int, ".")},${p.dec}`;
  };
  const fmtMoney = (c, cur) => (cur === "USD" ? fmtUsd(c) : fmtVes(c));
  const fmtRate = (m) => {
    const f = String(m % 1000).padStart(3, "0");
    return `${group(String(Math.floor(m / 1000)), ".")},${f.endsWith("0") ? f.slice(0, 2) : f}`;
  };
  const fmtDate = (iso) => iso.split("-").reverse().join("/");

  // Same separator rules as src/domain/parse-amount.ts, for the live preview only.
  function parseScaled(raw, decimals) {
    const t = String(raw || "").trim();
    if (!/^[\d.,]+$/.test(t)) return null;
    let int = t;
    let dec = "";
    const dot = t.includes(".");
    const comma = t.includes(",");
    if (dot && comma) {
      const ds = t.lastIndexOf(".") > t.lastIndexOf(",") ? "." : ",";
      const i = t.lastIndexOf(ds);
      int = t.slice(0, i).replace(/[.,]/g, "");
      dec = t.slice(i + 1);
    } else if (comma) {
      [int, dec = ""] = t.split(",");
    } else if (dot) {
      const parts = t.split(".");
      if (parts.slice(1).every((p) => p.length === 3)) int = parts.join("");
      else [int, dec = ""] = parts;
    }
    if (!/^\d*$/.test(int) || !/^\d*$/.test(dec) || dec.length > decimals) return null;
    const v =
      Number(int || "0") * 10 ** decimals + Number((dec || "").padEnd(decimals, "0") || "0");
    return v > 0 ? v : null;
  }

  // ---------- API
  async function api(path, options) {
    const res = await fetch(path, {
      ...options,
      headers: { "content-type": "application/json", authorization: `tma ${initData}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Error inesperado.");
    return data;
  }

  function showBanner(text, isError) {
    banner.textContent = text;
    banner.classList.toggle("error", Boolean(isError));
    banner.hidden = !text;
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.assign(node, props || {});
    (children || []).forEach((c) => node.append(c));
    return node;
  }

  // ---------- tabs
  document.querySelectorAll(".tabs button").forEach((btn) => {
    btn.addEventListener("click", () => {
      document
        .querySelectorAll(".tabs button")
        .forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
      document
        .querySelectorAll(".panel")
        .forEach((p) => (p.hidden = p.id !== `tab-${btn.dataset.tab}`));
      showBanner("");
      if (btn.dataset.tab === "summary") loadSummary();
      if (btn.dataset.tab === "recurring") loadRecurring();
      if (btn.dataset.tab === "list") loadList();
    });
  });

  // ---------- new expense
  function fillSelect(select, items, valueKey, labelKey, placeholder) {
    const options = items.map((it) =>
      el("option", {
        value: valueKey ? it[valueKey] : it,
        textContent: labelKey ? it[labelKey] : it,
      }),
    );
    if (placeholder)
      options.unshift(
        el("option", { value: "", textContent: placeholder, disabled: true, selected: true }),
      );
    select.replaceChildren(...options);
  }

  function updatePreview() {
    const cur = form.currency.value;
    const amount = parseScaled(form.amount.value, 2);
    const rate = parseScaled(form.rate.value, 3);
    const out = $("#preview");
    if (!amount) return (out.textContent = "");
    if (!rate)
      return (out.textContent = cur === "VES" ? "Indica la tasa para convertir a USD." : "");
    out.textContent =
      cur === "USD"
        ? `${fmtUsd(amount)} → ${fmtVes(Math.round((amount * rate) / 1000))}`
        : `${fmtVes(amount)} → ${fmtUsd(Math.round((amount * 1000) / rate))}`;
  }

  async function loadCatalog() {
    catalog = await api("/api/catalog");
    fillSelect(form.category, catalog.categories, "code", "name", "Elige…");
    fillSelect(form.method, catalog.methods, "code", "name", "Elige…");
    fillSelect(form.status, catalog.statuses);
    form.date.value = catalog.today;
    form.date.max = catalog.today;
    $("#summary-month").value = catalog.month;
    $("#list-month").value = catalog.month;
    if (catalog.rate) {
      form.rate.value = fmtRate(catalog.rate.rateMilli);
      $("#rate-hint").textContent =
        catalog.rate.source === "bcv"
          ? `Tasa BCV del ${fmtDate(catalog.rate.rateDate)}`
          : `Tu tasa del ${fmtDate(catalog.rate.rateDate)}`;
    } else {
      $("#rate-hint").textContent = "Sin tasa cargada. Para gastos en Bs. es obligatoria.";
    }
  }

  form.addEventListener("input", updatePreview);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      const fd = new FormData(form);
      const payload = Object.fromEntries(fd.entries());
      const { expense, budgetAlert } = await api("/api/expenses", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred("success");
      showBanner(
        `✅ Gasto #${expense.number} registrado: ${fmtMoney(expense.amountCents, expense.currency)} · ${expense.description}` +
          (budgetAlert ? `\n${budgetAlert}` : ""),
      );
      form.amount.value = "";
      form.description.value = "";
      form.note.value = "";
      updatePreview();
    } catch (e) {
      if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred("error");
      showBanner(`❌ ${e.message}`, true);
    } finally {
      submit.disabled = false;
    }
  });

  // ---------- summary (SVG bars, no libraries)
  function bars(items) {
    const ns = "http://www.w3.org/2000/svg";
    const wrap = el("div", { role: "img", ariaLabel: "Gasto por categoría" });
    items.forEach((b) => {
      const row = el("div", {
        className: "muted",
        textContent: `${b.name} · ${fmtUsd(b.usdCents)} · ${b.pct} %`,
      });
      const s = document.createElementNS(ns, "svg");
      s.setAttribute("viewBox", "0 0 100 8");
      s.setAttribute("preserveAspectRatio", "none");
      s.setAttribute("class", "bars");
      s.setAttribute("width", "100%");
      s.setAttribute("height", "10");
      const track = document.createElementNS(ns, "rect");
      track.setAttribute("class", "track");
      track.setAttribute("width", "100");
      track.setAttribute("height", "8");
      track.setAttribute("rx", "2");
      const bar = document.createElementNS(ns, "rect");
      bar.setAttribute("class", "bar");
      bar.setAttribute("width", String(Math.max(b.pct, 1)));
      bar.setAttribute("height", "8");
      bar.setAttribute("rx", "2");
      s.append(track, bar);
      wrap.append(row, s);
    });
    return wrap;
  }

  async function loadSummary() {
    const box = $("#summary");
    box.replaceChildren(el("p", { className: "muted", textContent: "Cargando…" }));
    try {
      const r = await api(`/api/summary?month=${encodeURIComponent($("#summary-month").value)}`);
      const s = r.summary;
      if (!s.count)
        return box.replaceChildren(
          el("p", { className: "muted", textContent: `Sin gastos en ${r.label}.` }),
          ...recurringLines(r),
        );
      const change =
        r.changePct === null
          ? ""
          : ` · vs. mes anterior: ${r.changePct > 0 ? "+" : ""}${r.changePct} %`;
      const nodes = [
        el("p", { className: "muted", textContent: `Resumen de ${r.label}` }),
        el("p", { className: "total", textContent: fmtUsd(s.totalUsdCents) }),
        el("p", {
          className: "muted",
          textContent: `${fmtVes(s.totalVesCents)} · ${s.count} gastos${change}`,
        }),
        el("h3", { textContent: "Por categoría" }),
        bars(s.byCategory),
      ];
      if (s.pending.count) {
        nodes.push(
          el("p", {
            className: "muted",
            textContent: `⏳ Pendientes/parciales: ${s.pending.count} · ${fmtUsd(s.pending.usdCents)}`,
          }),
        );
      }
      nodes.push(el("p", { className: "muted", textContent: "Anulados excluidos." }));
      nodes.push(...recurringLines(r));
      box.replaceChildren(...nodes);
    } catch (e) {
      box.replaceChildren();
      showBanner(`❌ ${e.message}`, true);
    }
  }

  async function loadList() {
    const ul = $("#expenses");
    ul.replaceChildren(el("li", { className: "muted", textContent: "Cargando…" }));
    try {
      const r = await api(`/api/expenses?month=${encodeURIComponent($("#list-month").value)}`);
      if (!r.expenses.length)
        return ul.replaceChildren(
          el("li", { className: "muted", textContent: "Sin gastos este mes." }),
        );
      ul.replaceChildren(
        ...r.expenses.map((e) =>
          el("li", {}, [
            el("span", { textContent: `#${e.number} ${e.description}` }),
            el("span", { className: "amount", textContent: fmtMoney(e.amountCents, e.currency) }),
            el("span", {
              className: "meta",
              textContent: `${fmtDate(e.spentOn)} · ${e.category} · ${e.paymentMethod}${e.status === "Pagado" ? "" : ` · ${e.status}`}`,
            }),
          ]),
        ),
      );
    } catch (e) {
      ul.replaceChildren();
      showBanner(`❌ ${e.message}`, true);
    }
  }

  // ---------- recurring (PLAN 9.2.7 and 9.2.9)
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /** "🔁 Recurrentes del mes: …" and the projection, as in the bot's /resumen. */
  function recurringLines(r) {
    const m = r.recurring;
    if (!m) return [];
    const ap = m.approx ? "≈" : "";
    const parts = [
      m.paid ? plural(m.paid, "pagado", "pagados") : "",
      m.pending ? plural(m.pending, "pendiente", "pendientes") : "",
      m.skipped ? plural(m.skipped, "omitido", "omitidos") : "",
    ].filter(Boolean);
    const out = [
      el("p", {
        className: "muted",
        textContent: `🔁 Recurrentes del mes: ${m.count} · ${ap}${fmtUsd(m.totalUsdCents)} — ${parts.join(" · ")}`,
      }),
    ];
    const p = r.projection;
    if (p) {
      out.push(
        el("p", {
          textContent: `📈 Gastado ${fmtUsd(p.spentUsdCents)} + por pagar ${ap}${fmtUsd(p.toPayUsdCents)} = proyectado ${ap}${fmtUsd(p.projectedUsdCents)}`,
        }),
      );
    }
    return out;
  }

  const amountText = (t) =>
    t.amountCents === null ? "monto variable" : fmtMoney(t.amountCents, t.currency);
  function dueText(date, today) {
    if (date === today) return "vence hoy";
    return date > today ? `vence el ${fmtDate(date)}` : `venció el ${fmtDate(date)}`;
  }

  function pendingItem(occ, today) {
    const t = occ.template;
    const variable = t.amountCents === null;
    const input = variable
      ? el("input", { inputMode: "decimal", placeholder: "Monto", className: "rec-amount" })
      : null;
    const pay = el("button", { type: "button", className: "rec-pay", textContent: "✅ Pagado" });
    pay.addEventListener("click", async () => {
      const body = { occurrenceId: occ.id };
      if (input) {
        if (!input.value.trim()) return input.focus();
        body.amount = input.value;
      }
      pay.disabled = true;
      try {
        const r = await api("/api/recurring/pay", { method: "POST", body: JSON.stringify(body) });
        const e = r.expense;
        showBanner(
          `✅ Gasto #${e.number} registrado: ${e.description} · ${fmtMoney(e.amountCents, e.currency)}` +
            (r.budgetAlert ? `\n${r.budgetAlert}` : ""),
        );
        if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred("success");
        await loadRecurring(true);
      } catch (err) {
        pay.disabled = false;
        showBanner(`❌ ${err.message}`, true);
      }
    });
    return el("li", {}, [
      el("span", { textContent: t.description }),
      el("span", { className: "amount", textContent: amountText(t) }),
      el("span", { className: "meta", textContent: dueText(occ.dueDate, today) }),
      el("span", { className: "rec-actions" }, input ? [input, pay] : [pay]),
    ]);
  }

  async function loadRecurring(keepBanner) {
    const pending = $("#rec-pending");
    const upcoming = $("#rec-upcoming");
    if (!keepBanner) showBanner("");
    pending.replaceChildren(el("li", { className: "muted", textContent: "Cargando…" }));
    upcoming.replaceChildren();
    try {
      const r = await api("/api/recurring");
      pending.replaceChildren(
        ...(r.pending.length
          ? r.pending.map((o) => pendingItem(o, r.today))
          : [el("li", { className: "muted", textContent: "Nada pendiente. 🎉" })]),
      );
      upcoming.replaceChildren(
        ...(r.upcoming.length
          ? r.upcoming.map((u) =>
              el("li", {}, [
                el("span", { textContent: u.description }),
                el("span", { className: "amount", textContent: amountText(u) }),
                el("span", { className: "meta", textContent: dueText(u.dueDate, r.today) }),
              ]),
            )
          : [el("li", { className: "muted", textContent: "Nada en los próximos 7 días." })]),
      );
    } catch (e) {
      pending.replaceChildren();
      showBanner(`❌ ${e.message}`, true);
    }
  }

  $("#summary-month").addEventListener("change", loadSummary);
  $("#list-month").addEventListener("change", loadList);

  if (!initData) {
    showBanner("Abre esta app desde el bot de Telegram con /app.", true);
    form.querySelector("button[type=submit]").disabled = true;
    return;
  }
  loadCatalog().catch((e) => showBanner(`❌ ${e.message}`, true));
})();
