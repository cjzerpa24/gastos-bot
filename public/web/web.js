// Gastos web dashboard — vanilla JS + Chart.js (self-hosted). PLAN Fase 7.
// Money arrives in integer cents; rates in milli (VES per USD × 1000).
// All dynamic text is set with textContent (never innerHTML).
"use strict";

(function () {
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  // ---------- language and theme (i18n.js, loaded in <head>)
  const prefs = window.GastosPrefs;
  const t = prefs.t;
  const en = () => prefs.lang === "en";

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
  // Spanish (VE): $1,234.56 · Bs. 1.234,56 · dd/mm/aaaa. English (US): Bs. 1,234.56 · mm/dd/yyyy.
  const fmtUsd = (c) => {
    const p = split(c);
    return `${p.sign}$${group(p.int, ",")}.${p.dec}`;
  };
  const fmtVes = (c) => {
    const p = split(c);
    return en()
      ? `${p.sign}Bs. ${group(p.int, ",")}.${p.dec}`
      : `${p.sign}Bs. ${group(p.int, ".")},${p.dec}`;
  };
  const fmtMoney = (c, cur) => (cur === "USD" ? fmtUsd(c) : fmtVes(c));
  const fmtRate = (m) => {
    const f = String(m % 1000).padStart(3, "0");
    const dec = f.endsWith("0") ? f.slice(0, 2) : f;
    const int = String(Math.floor(m / 1000));
    return en() ? `${group(int, ",")}.${dec}` : `${group(int, ".")},${dec}`;
  };
  const fmtDate = (iso) => {
    const [y, m, d] = iso.split("-");
    return en() ? `${m}/${d}/${y}` : `${d}/${m}/${y}`;
  };
  /** Day and month only, for chart axes. */
  const fmtDay = (iso) => (en() ? iso.slice(5).replace("-", "/") : fmtDate(iso).slice(0, 5));
  const MONTHS = {
    es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
    en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  };
  const MONTHS_LONG = {
    es: [
      "enero",
      "febrero",
      "marzo",
      "abril",
      "mayo",
      "junio",
      "julio",
      "agosto",
      "septiembre",
      "octubre",
      "noviembre",
      "diciembre",
    ],
    en: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
  };
  const monthIndex = (ym) => Number(ym.slice(5, 7)) - 1;
  const fmtMonth = (ym) => `${MONTHS[prefs.lang][monthIndex(ym)]} ${ym.slice(0, 4)}`;
  const fmtMonthLong = (ym) => MONTHS_LONG[prefs.lang][monthIndex(ym)];
  const statusLabel = (s) => t(`status.${s}`);
  const budgetAlertText = (a) =>
    t(a.threshold === 100 ? "budget.alert100" : "budget.alertN", {
      threshold: a.threshold,
      category: a.category,
      month: fmtMonthLong(a.month),
      amounts: t("budget.alertAmounts", {
        spent: fmtUsd(a.spentCents),
        limit: fmtUsd(a.limitCents),
        pct: Math.round((a.spentCents * 100) / a.limitCents),
      }),
    });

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

  // ---------- dates (America/Caracas comes from the server's `today`)
  const addDays = (iso, n) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const monthStart = (iso) => `${iso.slice(0, 8)}01`;
  const prevMonth = (iso) => {
    const start = monthStart(iso);
    const end = addDays(start, -1);
    return { from: monthStart(end), to: end };
  };

  // ---------- API
  class AuthError extends Error {}

  async function api(path, options) {
    const opts = options || {};
    const res = await fetch(path, {
      method: opts.method || (opts.body ? "POST" : "GET"),
      headers: opts.body ? { "content-type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    const error = prefs.serverText(data.error) || t("error.unexpected");
    if (res.status === 401 && path !== "/api/web/login") throw new AuthError(error);
    if (!res.ok) throw new Error(error);
    return data;
  }

  const banner = $("#banner");
  let bannerTimer = 0;
  function showBanner(text, kind) {
    banner.textContent = text;
    banner.className = `banner ${kind || ""}`;
    banner.hidden = !text;
    clearTimeout(bannerTimer);
    if (text && kind === "ok") bannerTimer = setTimeout(() => (banner.hidden = true), 5000);
  }

  function handleError(e) {
    if (e instanceof AuthError) return showLogin(t("login.sessionEnded"));
    showBanner(`❌ ${e.message}`, "error");
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.assign(node, props || {});
    (children || []).forEach((c) => node.append(c));
    return node;
  }

  function fillSelect(select, items, opts) {
    const o = opts || {};
    const options = items.map((it) =>
      el("option", { value: o.value ? it[o.value] : it, textContent: o.label ? it[o.label] : it }),
    );
    if (o.placeholder !== undefined) {
      options.unshift(
        el("option", {
          value: "",
          textContent: o.placeholder,
          disabled: Boolean(o.required),
          selected: true,
        }),
      );
    }
    select.replaceChildren(...options);
  }

  // ---------- state
  let catalog = null;
  let today = new Date().toISOString().slice(0, 10);
  const charts = {};

  // ---------- views
  const AUTH_FORMS = ["login-form", "forgot-form", "reset-form"];

  function formMessage(form, selector, text) {
    const node = $(selector, form);
    node.textContent = text || "";
    node.hidden = !text;
  }

  function showAuthForm(id) {
    $("#app-view").hidden = true;
    $("#login-view").hidden = false;
    AUTH_FORMS.forEach((f) => ($("#" + f).hidden = f !== id));
    const form = $("#" + id);
    $$(".error, .ok-text", form).forEach((n) => (n.hidden = true));
    $$("input[type=password]", form).forEach((i) => (i.value = ""));
    const first = $("input", form);
    if (first) first.focus();
  }

  function showLogin(message) {
    showAuthForm("login-form");
    const err = $("#login-error");
    err.className = "error";
    err.textContent = message || "";
    err.hidden = !message;
  }

  async function showApp() {
    $("#login-view").hidden = true;
    $("#app-view").hidden = false;
    const [me, cat] = await Promise.all([api("/api/web/me"), api("/api/web/catalog")]);
    showMe(me.user);
    catalog = cat;
    today = cat.today;
    setupForms();
    setPreset("month");
    await loadDashboard();
  }

  // ---------- login / logout
  $("#login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    $("#login-error").hidden = true;
    try {
      await api("/api/web/login", {
        body: { identifier: form.identifier.value.trim(), password: form.password.value },
      });
      form.password.value = "";
      await showApp();
    } catch (e) {
      form.password.value = "";
      $("#login-error").textContent = e.message;
      $("#login-error").hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $("#logout").addEventListener("click", async () => {
    await api("/api/web/logout", { body: {} }).catch(() => undefined);
    Object.values(charts).forEach((c) => c.destroy());
    showLogin();
  });

  // ---------- forgot / reset password
  $$("[data-show]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.show;
      if (id === "login-form") showLogin();
      else showAuthForm(id);
    }),
  );

  $("#forgot-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    formMessage(form, ".error", "");
    formMessage(form, ".ok-text", "");
    try {
      const r = await api("/api/web/forgot", {
        body: { identifier: form.identifier.value.trim() },
      });
      formMessage(form, ".ok-text", "✅ " + prefs.serverText(r.message));
    } catch (e) {
      formMessage(form, ".error", e.message);
    } finally {
      btn.disabled = false;
    }
  });

  let resetToken = "";
  $("#reset-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    formMessage(form, ".error", "");
    if (form.password.value !== form.confirm.value) {
      formMessage(form, ".error", t("reset.mismatch"));
      return;
    }
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    try {
      await api("/api/web/reset", { body: { token: resetToken, password: form.password.value } });
      resetToken = "";
      showLogin();
      const info = $("#login-error");
      info.textContent = t("reset.done");
      info.className = "ok-text";
      info.hidden = false;
    } catch (e) {
      formMessage(form, ".error", e.message);
    } finally {
      form.password.value = "";
      form.confirm.value = "";
      btn.disabled = false;
    }
  });

  // ---------- account
  /** Top bar: the full name when set, else the masked email/phone (also as the tooltip). */
  function showMe(user) {
    $("#me").textContent = user.fullName || user.identifier;
    $("#me").title = user.identifier;
    $("#name-form").fullName.value = user.fullName || "";
    meUser = user;
  }
  let meUser = null;

  $("#name-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const nameForm = ev.currentTarget;
    formMessage(nameForm, ".error", "");
    const btn = $("button[type=submit]", nameForm);
    btn.disabled = true;
    try {
      const r = await api("/api/web/profile", { body: { fullName: nameForm.fullName.value } });
      showMe({ ...meUser, fullName: r.fullName });
      showBanner(
        r.fullName ? t("acct.nameSaved", { name: r.fullName }) : t("acct.nameRemoved"),
        "ok",
      );
    } catch (e) {
      if (e instanceof AuthError) return handleError(e);
      formMessage(nameForm, ".error", e.message);
    } finally {
      btn.disabled = false;
    }
  });

  $("#password-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget;
    formMessage(form, ".error", "");
    if (form.password.value !== form.confirm.value) {
      formMessage(form, ".error", t("acct.mismatch"));
      return;
    }
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    try {
      await api("/api/web/password", {
        body: { current: form.current.value, password: form.password.value },
      });
      showBanner(t("acct.changed"), "ok");
    } catch (e) {
      if (e instanceof AuthError) return handleError(e);
      formMessage(form, ".error", e.message);
    } finally {
      $$("input", form).forEach((i) => (i.value = ""));
      btn.disabled = false;
    }
  });

  $("#logout-all").addEventListener("click", async () => {
    if (!confirm(t("acct.confirmLogoutAll"))) return;
    try {
      await api("/api/web/logout-all", { body: {} });
    } catch (e) {
      if (!(e instanceof AuthError)) return handleError(e);
    }
    Object.values(charts).forEach((c) => c.destroy());
    showLogin(t("login.allClosed"));
  });

  // ---------- tabs
  $$(".tabs button").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
      $$(".panel").forEach((p) => (p.hidden = p.id !== `tab-${btn.dataset.tab}`));
      showBanner("");
      if (btn.dataset.tab === "dashboard") loadDashboard().catch(handleError);
      else if (btn.dataset.tab === "expenses") loadList(1).catch(handleError);
    });
  });

  // ---------- dashboard
  const rangeForm = $("#range-form");

  function setPreset(name) {
    let from = monthStart(today);
    let to = today;
    if (name === "prev") ({ from, to } = prevMonth(today));
    if (name === "30") from = addDays(today, -29);
    if (name === "year") from = `${today.slice(0, 4)}-01-01`;
    rangeForm.from.value = from;
    rangeForm.to.value = to;
    $$("[data-preset]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.preset === name)),
    );
  }

  $$("[data-preset]").forEach((b) =>
    b.addEventListener("click", () => {
      setPreset(b.dataset.preset);
      loadDashboard().catch(handleError);
    }),
  );
  rangeForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    $$("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    loadDashboard().catch(handleError);
  });

  function css(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // Categorical palette, distinguishable in light and dark themes.
  const PALETTE = [
    "#4e79a7",
    "#f28e2b",
    "#e15759",
    "#76b7b2",
    "#59a14f",
    "#edc948",
    "#b07aa1",
    "#ff9da7",
    "#9c755f",
    "#bab0ac",
    "#2f9e9e",
    "#8cd17d",
    "#d37295",
    "#a0cbe8",
  ];

  function drawDonut(id, buckets) {
    const canvas = $(`#${id}`);
    const card = canvas.closest(".chart-card");
    const empty = !buckets.length;
    $(".empty", card).hidden = !empty;
    $(".chart-box", card).hidden = empty;
    charts[id]?.destroy();
    if (empty) return;
    charts[id] = new Chart(canvas, {
      type: "doughnut",
      data: {
        labels: buckets.map((b) => b.name),
        datasets: [
          {
            data: buckets.map((b) => b.usdCents / 100),
            backgroundColor: buckets.map((_, i) => PALETTE[i % PALETTE.length]),
            borderColor: css("--surface"),
            borderWidth: 2,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        cutout: "58%",
        plugins: {
          legend: {
            position: window.innerWidth < 600 ? "bottom" : "right",
            labels: { color: css("--text"), boxWidth: 12 },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const b = buckets[ctx.dataIndex];
                return t("dash.tooltip", {
                  name: b.name,
                  amount: fmtUsd(b.usdCents),
                  pct: b.pct,
                  count: b.count,
                });
              },
            },
          },
        },
      },
    });
  }

  function drawSeries(series) {
    const byMonth = series.granularity === "month";
    $("#series-title").dataset.i18n = byMonth ? "dash.byMonth" : "dash.byDay";
    $("#series-title").textContent = t($("#series-title").dataset.i18n);
    charts.series?.destroy();
    const grid = css("--border");
    const text = css("--muted");
    charts.series = new Chart($("#chart-series"), {
      type: "bar",
      data: {
        labels: series.points.map((p) => (byMonth ? fmtMonth(p.key) : fmtDay(p.key))),
        datasets: [
          {
            label: "USD",
            data: series.points.map((p) => p.usdCents / 100),
            backgroundColor: css("--accent"),
            borderRadius: 4,
          },
        ],
      },
      options: {
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => {
                const p = series.points[items[0].dataIndex];
                return byMonth ? fmtMonth(p.key) : fmtDate(p.key);
              },
              label: (ctx) => ` ${fmtUsd(series.points[ctx.dataIndex].usdCents)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: text, maxRotation: 0, autoSkip: true } },
          y: {
            beginAtZero: true,
            grid: { color: grid },
            ticks: { color: text, callback: (v) => `$${v}` },
          },
        },
      },
    });
  }

  async function loadDashboard() {
    const qs = new URLSearchParams({ from: rangeForm.from.value, to: rangeForm.to.value });
    const d = await api(`/api/web/dashboard?${qs}`);
    const s = d.summary;
    $("#kpi-usd").textContent = fmtUsd(s.totalUsdCents);
    $("#kpi-ves").textContent = fmtVes(s.totalVesCents);
    $("#kpi-count").textContent = String(s.count);
    $("#kpi-pending").textContent = s.pending.count
      ? `${s.pending.count} · ${fmtUsd(s.pending.usdCents)}`
      : "0";
    drawDonut("chart-category", s.byCategory);
    drawDonut("chart-method", s.byMethod);
    drawSeries(d.series);
    await loadBudgets();
  }

  // ---------- budgets (PLAN 6.3)
  const budgetForm = $("#budget-form");

  function budgetLevel(p) {
    return p >= 100 ? "over" : p >= 80 ? "warn" : "ok";
  }

  function budgetRow(b) {
    const left = b.limitCents - b.spentCents;
    const fill = el("span", { className: `bar-fill ${budgetLevel(b.percent)}` });
    fill.style.width = `${Math.min(100, Math.max(0, b.percent))}%`;
    const remove = el("button", {
      type: "button",
      className: "ghost small remove",
      textContent: "✕",
      title: t("budget.remove"),
    });
    remove.setAttribute("aria-label", t("budget.removeOf", { category: b.category }));
    remove.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (!confirm(t("budget.confirmRemove", { category: b.category }))) return;
      try {
        await api("/api/web/budgets", {
          body: { category: b.code || "", name: b.category, amount: "0" },
        });
        showBanner(t("budget.removed", { category: b.category }), "ok");
        await loadBudgets();
      } catch (e) {
        handleError(e);
      }
    });
    const row = el("li", { className: "budget-row", tabIndex: 0 }, [
      el("div", { className: "budget-head" }, [
        el("strong", { textContent: b.category }),
        el("span", {
          className: "muted small",
          textContent:
            t("budget.line", {
              spent: fmtUsd(b.spentCents),
              limit: fmtUsd(b.limitCents),
              pct: b.percent,
            }) +
            (left >= 0
              ? t("budget.left", { amount: fmtUsd(left) })
              : t("budget.over", { amount: fmtUsd(-left) })),
        }),
        remove,
      ]),
      el("span", { className: "bar" }, [fill]),
    ]);
    const edit = () => {
      if (!b.code) return;
      budgetForm.category.value = b.code;
      const fixed = (b.limitCents / 100).toFixed(2);
      budgetForm.amount.value = en() ? fixed : fixed.replace(".", ",");
      budgetForm.amount.focus();
    };
    row.addEventListener("click", edit);
    row.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") edit();
    });
    return row;
  }

  async function loadBudgets() {
    const month = rangeForm.to.value.slice(0, 7);
    const d = await api(`/api/web/budgets?${new URLSearchParams({ month })}`);
    $("#budgets-title").textContent = t("budget.titleMonth", { month: fmtMonth(d.month) });
    $("#budget-list").replaceChildren(...d.budgets.map(budgetRow));
    $("#budgets-empty").hidden = d.budgets.length > 0;
  }

  budgetForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("button[type=submit]", budgetForm);
    btn.disabled = true;
    try {
      const r = await api("/api/web/budgets", {
        body: { category: budgetForm.category.value, amount: budgetForm.amount.value },
      });
      showBanner(
        r.removed
          ? t("budget.removed", { category: r.removed })
          : t("budget.saved", { category: r.saved, amount: fmtUsd(r.amountCents) }),
        "ok",
      );
      budgetForm.amount.value = "";
      await loadBudgets();
    } catch (e) {
      handleError(e);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- expenses: form
  const form = $("#expense-form");
  const filterForm = $("#filter-form");

  // Keeps the selection when the options are rebuilt in another language.
  function refill(select, items, opts) {
    const keep = select.value;
    fillSelect(select, items, opts);
    if (keep && [...select.options].some((o) => o.value === keep && !o.disabled))
      select.value = keep;
  }

  /** Select placeholders, statuses and the rate hint: they depend on the language. */
  function localizeForms() {
    const choose = t("exp.choose");
    const opts = { value: "code", label: "name", placeholder: choose };
    refill(budgetForm.category, catalog.categories, opts);
    refill(form.category, catalog.categories, { ...opts, required: true });
    refill(form.method, catalog.methods, { ...opts, required: true });
    const statuses = catalog.statuses.map((s) => ({ value: s, label: statusLabel(s) }));
    refill(form.status, statuses, { value: "value", label: "label" });
    refill(filterForm.status, statuses, {
      value: "value",
      label: "label",
      placeholder: t("filter.allM"),
    });
    const names = (items, used) =>
      [...new Set([...items.map((i) => i.name), ...used])].sort((a, b) => a.localeCompare(b, "es"));
    refill(filterForm.category, names(catalog.categories, catalog.used.categories), {
      placeholder: t("filter.allF"),
    });
    refill(filterForm.method, names(catalog.methods, catalog.used.methods), {
      placeholder: t("filter.allM"),
    });
    $$("[data-num-placeholder]").forEach((i) => {
      if (!i.dataset.esPlaceholder) i.dataset.esPlaceholder = i.placeholder;
      i.placeholder = en() ? i.dataset.numPlaceholder : i.dataset.esPlaceholder;
    });
    if (catalog.rate) {
      const date = fmtDate(catalog.rate.rateDate);
      $("#rate-hint").textContent = t(
        catalog.rate.source === "bcv" ? "exp.rateBcv" : "exp.rateOwn",
        { date },
      );
    } else {
      $("#rate-hint").textContent = t("exp.noRate");
    }
  }

  function setupForms() {
    form.date.value = today;
    form.date.max = today;
    form.rate.value = catalog.rate ? fmtRate(catalog.rate.rateMilli) : "";
    // Filters list current names plus names used in past expenses (hidden or deleted items too).
    for (const sel of [budgetForm.category, form.category, form.method, form.status])
      sel.replaceChildren();
    for (const sel of [filterForm.category, filterForm.method, filterForm.status])
      sel.replaceChildren();
    localizeForms();
    resetFilters();
  }

  function updatePreview() {
    const cur = form.currency.value;
    const amount = parseScaled(form.amount.value, 2);
    const rate = parseScaled(form.rate.value, 3);
    const out = $("#preview");
    if (!amount) return (out.textContent = "");
    if (!rate) return (out.textContent = cur === "VES" ? t("exp.needRate") : "");
    out.textContent =
      cur === "USD"
        ? `${fmtUsd(amount)} → ${fmtVes(Math.round((amount * rate) / 1000))}`
        : `${fmtVes(amount)} → ${fmtUsd(Math.round((amount * 1000) / rate))}`;
  }
  form.addEventListener("input", updatePreview);

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    try {
      const payload = Object.fromEntries(new FormData(form).entries());
      const { expense, budgetAlert, budgetAlertInfo } = await api("/api/web/expenses", {
        body: payload,
      });
      const alert = budgetAlertInfo ? budgetAlertText(budgetAlertInfo) : budgetAlert;
      showBanner(
        t("exp.saved", {
          number: expense.number,
          amount: fmtMoney(expense.amountCents, expense.currency),
          description: expense.description,
        }) + (alert ? `\n${alert}` : ""),
        alert ? "warn" : "ok",
      );
      form.amount.value = "";
      form.description.value = "";
      form.note.value = "";
      updatePreview();
      await loadList(1);
    } catch (e) {
      handleError(e);
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- expenses: list
  let page = 1;
  let pages = 1;

  function resetFilters() {
    // Not form.reset(): that would re-fire the "reset" listener below.
    for (const name of ["category", "method", "status", "min", "max"]) filterForm[name].value = "";
    filterForm.from.value = monthStart(today);
    filterForm.to.value = today;
  }

  function filterQuery() {
    const qs = new URLSearchParams();
    for (const [k, v] of new FormData(filterForm).entries())
      if (String(v).trim()) qs.set(k, String(v).trim());
    return qs;
  }

  filterForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    loadList(1).catch(handleError);
  });
  filterForm.addEventListener("reset", (ev) => {
    ev.preventDefault();
    resetFilters();
    loadList(1).catch(handleError);
  });
  $("#export").addEventListener("click", (ev) => {
    ev.currentTarget.href = `/api/web/export.csv?${filterQuery()}`;
  });
  $("#prev").addEventListener("click", () => loadList(page - 1).catch(handleError));
  $("#next").addEventListener("click", () => loadList(page + 1).catch(handleError));

  async function loadList(p) {
    const qs = filterQuery();
    qs.set("page", String(Math.max(1, p)));
    const r = await api(`/api/web/expenses?${qs}`);
    page = r.page;
    pages = Math.max(1, Math.ceil(r.total / r.pageSize));
    $("#list-summary").textContent = r.total
      ? t("list.summary", { count: r.total, total: fmtUsd(r.sumUsdCents) })
      : t("list.none");
    $("#rows").replaceChildren(
      ...r.expenses.map((e) =>
        el("tr", { className: e.status === "Anulado" ? "voided" : "" }, [
          el("td", { textContent: `#${e.number}` }),
          el("td", { textContent: fmtDate(e.spentOn) }),
          el("td", {
            className: "desc",
            textContent: e.note ? `${e.description} — ${e.note}` : e.description,
          }),
          el("td", { textContent: e.category }),
          el("td", { textContent: e.paymentMethod }),
          el("td", {}, [
            el("span", { className: `badge ${e.status}`, textContent: statusLabel(e.status) }),
          ]),
          el("td", { className: "num", textContent: fmtMoney(e.amountCents, e.currency) }),
          el("td", {
            className: "num",
            textContent: e.amountUsdCents === null ? "—" : fmtUsd(e.amountUsdCents),
            // Where the rate came from (PLAN 8.9), on hover.
            title:
              e.rateMilli === null
                ? ""
                : t("rate.tip", {
                    rate: fmtRate(e.rateMilli),
                    source: t(`rate.src.${e.rateSource ?? "old"}`),
                  }),
          }),
        ]),
      ),
    );
    $("#page-info").textContent = t("list.page", { page, pages });
    $("#prev").disabled = page <= 1;
    $("#next").disabled = page >= pages;
  }

  // ---------- start
  // A reset link from Telegram: /web/#reset=<token>. Drop it from the address bar right away.
  // Also handled on hashchange: the link may open in a tab that already shows the page.
  function openResetLink() {
    const match = /^#reset=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (!match) return false;
    resetToken = match[1];
    history.replaceState(null, "", location.pathname);
    Object.values(charts).forEach((c) => c.destroy());
    showAuthForm("reset-form");
    return true;
  }
  window.addEventListener("hashchange", openResetLink);

  // "🖥 Abrir el dashboard" in the bot: /web/#login=<token>, single use, 5 minutes.
  function openLoginLink() {
    const match = /^#login=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (!match) return false;
    history.replaceState(null, "", location.pathname);
    Object.values(charts).forEach((c) => c.destroy());
    api("/api/web/link-login", { body: { token: match[1] } })
      .then(() => showApp())
      .catch((e) => showLogin(e.message));
    return true;
  }
  window.addEventListener("hashchange", openLoginLink);

  // "Crear cuenta": deep link to the bot, which starts /registro on START.
  api("/api/web/bot")
    .then((b) => {
      if (!/^[A-Za-z0-9_]{5,32}$/.test(b.username || "")) return;
      const link = $("#signup-link");
      link.href = `https://t.me/${b.username}?start=registro`;
      link.hidden = false;
      const fallback = $("#signup-fallback");
      fallback.dataset.i18n = "login.signupFallbackBot";
      fallback.dataset.bot = b.username;
      fallback.textContent = t("login.signupFallbackBot", { bot: b.username });
    })
    .catch(() => undefined);

  // ---------- language and theme switches
  function syncPrefControls() {
    $$("[data-lang]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.lang === prefs.lang)),
    );
    const dark = prefs.theme === "dark";
    $$("[data-theme-toggle]").forEach((b) => {
      b.textContent = dark ? "☀️" : "🌙";
      const label = t(dark ? "pref.themeToLight" : "pref.themeToDark");
      b.title = label;
      b.setAttribute("aria-label", label);
    });
  }

  const activeTab = () => $(".tabs button[aria-selected=true]")?.dataset.tab;

  // Charts read the colors from CSS variables and the labels from the dictionary: redraw.
  function rerender(what) {
    syncPrefControls();
    const fallback = $("#signup-fallback");
    if (fallback.dataset.bot)
      fallback.textContent = t("login.signupFallbackBot", { bot: fallback.dataset.bot });
    if ($("#app-view").hidden || !catalog) return;
    if (what === "lang") {
      showBanner("");
      $$(".error, .ok-text").forEach((n) => (n.hidden = true));
      localizeForms();
      updatePreview();
    }
    const tab = activeTab();
    if (tab === "dashboard") loadDashboard().catch(handleError);
    else if (tab === "expenses" && what === "lang") loadList(page).catch(handleError);
  }

  $$("[data-lang]").forEach((b) =>
    b.addEventListener("click", () => prefs.setLang(b.dataset.lang)),
  );
  $$("[data-theme-toggle]").forEach((b) => b.addEventListener("click", () => prefs.toggleTheme()));
  prefs.onChange(rerender);
  prefs.apply();
  syncPrefControls();

  if (!openResetLink() && !openLoginLink()) {
    api("/api/web/me")
      .then(() => showApp())
      .catch((e) => (e instanceof AuthError ? showLogin() : handleError(e)));
  }
})();
