import { supabase } from "../supabaseClient.js";
import { apiFetch } from "../api.js";
import { navigate } from "../router.js";
import { escapeHtml, relativeTime } from "../util.js";
import { emitDataChanged, onDataChanged, debounce } from "../lib/events.js";
import { mountCaseFilters, filtersToQuery } from "../components/caseFilters.js";
import { digestHomeActivity, homeActivityLabel } from "../lib/homeActivity.js";
import { groupCasesByDomain } from "/shared/taxonomy.js";
import { readDesk, onDeskChanged } from "../lib/deskPref.js";

async function getUserWithTimeout(ms = 3000) {
  try {
    const result = await Promise.race([
      supabase.auth.getUser(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("getUser timeout")), ms)
      ),
    ]);
    return result.data?.user ?? null;
  } catch {
    return null;
  }
}

let currentUser = null;
let currentFilters = { domain: readDesk() || null };
let viewMode = "cards";
let filterBar = null;
let loadCasesGen = 0;

export async function mount(container) {
  const user = await getUserWithTimeout();
  currentUser = user;
  const firstName = user?.email?.split("@")[0] || "there";

  container.innerHTML = `
    <div>
      <div id="welcome-banner" class="onboarding-card mb-8">
        <p class="text-sm uppercase tracking-wide text-[#43e2d2] mb-1">Opportunity desk</p>
        <h1 class="text-2xl md:text-3xl font-bold text-[#ffb779] mb-2">Welcome back, ${escapeHtml(firstName)}</h1>
        <p class="text-[#e5e2e1]/70 text-sm max-w-2xl">
          Watch clusters and add expert opinion from the desk in the rail. Amateur fixes do not close a gap.
        </p>
      </div>
      <section id="activity-strip" class="activity-strip mb-6 hidden"></section>
      <section id="metrics-row" class="metrics-row mb-8 hidden"></section>
      <section class="mb-10">
        <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 class="text-xl font-semibold text-[#ffb779]">Clusters</h2>
          <div class="flex gap-2">
            <button type="button" id="view-cards" class="btn-ghost text-sm view-toggle view-toggle--active">Cards</button>
            <button type="button" id="view-table" class="btn-ghost text-sm view-toggle">Table</button>
          </div>
        </div>
        <div id="home-filters" class="mb-4"></div>
        <div id="cases" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3"></div>
      </section>
    </div>
  `;

  if (!user) return () => {};

  document.getElementById("view-cards")?.addEventListener("click", () => {
    viewMode = "cards";
    document.getElementById("view-cards")?.classList.add("view-toggle--active");
    document.getElementById("view-table")?.classList.remove("view-toggle--active");
    loadCases(user);
  });
  document.getElementById("view-table")?.addEventListener("click", () => {
    viewMode = "table";
    document.getElementById("view-table")?.classList.add("view-toggle--active");
    document.getElementById("view-cards")?.classList.remove("view-toggle--active");
    loadCases(user);
  });

  filterBar = mountCaseFilters(document.getElementById("home-filters"), {
    hideDomain: true,
    onChange: (filters) => {
      currentFilters = { ...filters, domain: readDesk() || null };
      loadCases(user);
    },
  });

  const refresh = debounce(() => {
    loadCases(user);
    loadActivity();
    loadMetrics();
  }, 300);

  await loadCases(user);
  await loadActivity();
  await loadMetrics();

  const unsubData = onDataChanged(refresh);
  const unsubDesk = onDeskChanged((desk) => {
    const next = desk || null;
    if ((currentFilters.domain || null) === next) return;
    currentFilters = { ...currentFilters, domain: next };
    loadCases(user);
  });

  return () => {
    unsubData();
    unsubDesk();
    filterBar?.();
    filterBar = null;
  };
}

async function loadActivity() {
  const strip = document.getElementById("activity-strip");
  if (!strip) return;
  try {
    const { items } = await apiFetch("/activity/recent?limit=24");
    const digested = digestHomeActivity(items || [], currentUser?.id).slice(0, 5);
    if (!digested.length) {
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    strip.innerHTML = `
      <p class="activity-strip__title">Living Archive activity</p>
      <ul class="activity-strip__list">
        ${digested
          .map((item) => {
            const label = escapeHtml(homeActivityLabel(item));
            const time = escapeHtml(relativeTime(item.created_at));
            const you = item.mine ? " activity-strip__item--you" : "";
            const inner = `
              <span class="activity-strip__dot" aria-hidden="true"></span>
              <span class="activity-strip__text">${label}</span>
              <span class="activity-strip__time">${time}</span>`;
            if (!item.case_id) {
              return `<li class="activity-strip__item${you}">${inner}</li>`;
            }
            return `<li>
              <button type="button" class="activity-strip__item${you}" data-case="${escapeHtml(item.case_id)}">${inner}</button>
            </li>`;
          })
          .join("")}
      </ul>`;
    strip.querySelectorAll("[data-case]").forEach((btn) => {
      btn.addEventListener("click", () => navigate("case", { id: btn.dataset.case }));
    });
  } catch {
    strip.classList.add("hidden");
  }
}

async function loadMetrics() {
  const row = document.getElementById("metrics-row");
  if (!row) return;
  try {
    const m = await apiFetch("/metrics/summary");
    const domains = m.byDomain ?? {};
    row.classList.remove("hidden");
    row.innerHTML = `
      <div class="metrics-row__inner">
        <button type="button" class="metrics-pill" data-filter-status="published">${m.totals?.published ?? 0} published</button>
        <button type="button" class="metrics-pill" data-filter-status="pending">${m.totals?.pending ?? 0} pending</button>
        <span class="metrics-pill metrics-pill--static">${m.totals?.newToday ?? 0} new today</span>
        ${Object.entries(domains)
          .slice(0, 4)
          .map(
            ([d, n]) =>
              `<button type="button" class="metrics-pill metrics-pill--domain" data-filter-domain="${escapeHtml(d)}">${escapeHtml(d)}: ${n}</button>`
          )
          .join("")}
      </div>`;
    row.querySelectorAll("[data-filter-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterBar?.setFilters?.({ status: btn.dataset.filterStatus, domain: "" });
      });
    });
    row.querySelectorAll("[data-filter-domain]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterBar?.setFilters?.({ domain: btn.dataset.filterDomain, status: "" });
      });
    });
  } catch {
    row.classList.add("hidden");
  }
}

function quadrantLabel(value) {
  return String(value || "").replace(/_/g, " ");
}

function confirmSegments(count, required) {
  const n = Math.max(1, Number(required) || 5);
  const filled = Math.min(n, Number(count) || 0);
  return Array.from({ length: n }, (_, i) =>
    `<span class="confirm-seg${i < filled ? " is-on" : ""}"></span>`
  ).join("");
}

function renderCard(c, user) {
  const card = document.createElement("div");
  const isPending = c.status === "pending";
  const claimed = user?.id && c.claimed_by === user.id;
  const mergeCount = Array.isArray(c.permalinks) ? c.permalinks.length : 0;
  const canValidate = Boolean(user?.id) && isPending && !c.user_confirmed;
  const required = c.confirmations_required ?? 5;

  card.className = `rounded p-4 text-white cursor-pointer transition ${
    c.lifecycle_state === "green"
      ? "bg-[#123832] border border-[#43e2d2]/50"
      : c.lifecycle_state === "orange"
        ? "bg-[#4a2f1f] border border-[#ffb779]/50"
        : "bg-[#201a16] border border-[#534438]/40"
  }`;

  card.innerHTML = `
    <div class="flex justify-between gap-2">
      <h2 class="text-lg font-bold">${escapeHtml(c.topic)}</h2>
    </div>
    <div class="case-badges">
      ${c.desk_line ? `<span class="badge badge--primary">${escapeHtml(c.desk_line)}</span>` : ""}
      <span class="badge badge--score">Gap ${c.gap_score ?? "—"}</span>
      ${
        !isPending && c.matrix_quadrant
          ? `<span class="badge badge--score">${escapeHtml(quadrantLabel(c.matrix_quadrant))}</span>`
          : ""
      }
    </div>
    <p class="text-[#e5e2e1]/75 text-sm mt-1">${escapeHtml(c.summary)}</p>
    <p class="text-xs text-[#e5e2e1]/45 mt-2">Source · ${escapeHtml(c.source || "user")}</p>
    ${c.disclaimer ? `<p class="badge badge--warn mt-2">${escapeHtml(c.disclaimer)}</p>` : ""}
    ${isPending ? `
      <div class="mt-3">
        <div class="confirm-segments" aria-label="Pending ${c.confirmation_count}/${required} validations">${confirmSegments(c.confirmation_count, required)}</div>
        <p class="text-xs text-[#e5e2e1]/45 mt-1">Pending · ${c.confirmation_count}/${required}</p>
      </div>` : ""}
    ${mergeCount > 1 ? `<p class="text-xs text-[#43e2d2]/60 mt-1">+${mergeCount - 1} signals merged</p>` : ""}
    <div class="flex flex-wrap gap-2 mt-3 action-buttons">
      ${canValidate ? `<button type="button" class="btn-validate bg-[#43e2d2] text-[#13100d] font-semibold px-3 py-1 rounded text-sm">Validate</button>` : ""}
      ${isPending && c.user_confirmed ? `<button type="button" class="btn-validated" disabled>✓ Validated</button>` : ""}
      ${isPending && !user?.id ? `<span class="text-xs text-[#e5e2e1]/50 py-1">Sign in to validate</span>` : ""}
      ${c.status === "published" ? `
        <button type="button" class="btn-watch bg-[#2a2a2a] text-[#43e2d2] px-3 py-1 rounded text-sm">${c.user_watched ? "Watching" : "Watch"}</button>
        <button type="button" class="btn-claim bg-[#cd7f32] text-[#13100d] font-semibold px-3 py-1 rounded text-sm">${claimed ? "Stop pursuing" : "Pursue"}</button>
        <button type="button" class="btn-pain bg-[#2a2a2a] text-[#ffb779] px-3 py-1 rounded text-sm">${c.user_pained ? "Seen this" : "I see this too"}</button>
        <button type="button" class="btn-opinion bg-[#43e2d2]/20 text-[#43e2d2] px-3 py-1 rounded text-sm">Opinion</button>
      ` : ""}
    </div>
  `;

  card.addEventListener("click", (e) => {
    if (e.target.closest(".action-buttons")) return;
    navigate("case", { id: c.id });
  });

  const actions = card.querySelector(".action-buttons");
  if (actions) {
    actions.addEventListener("click", (e) => e.stopPropagation());
    wireCardActions(card, c, user);
  }

  return card;
}

function wireCardActions(card, c, user) {
  card.querySelector(".btn-validate")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!user?.id) {
      alert("Please sign in to validate.");
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Validating…";
    try {
      const r = await apiFetch(`/cases/${c.id}/confirm`, { method: "POST", body: "{}" });
      emitDataChanged("validate");
      if (r.published) alert("Published to matrix!");
      await loadCases(user);
      loadActivity();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = "Validate";
      alert(err.message);
    }
  });

  card.querySelector(".btn-watch")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await apiFetch(`/cases/${c.id}/watch`, { method: "POST", body: "{}" });
      emitDataChanged("watch");
      await loadCases(user);
    } catch (err) {
      alert(err.message);
    }
  });

  card.querySelector(".btn-claim")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await apiFetch(`/cases/${c.id}/toggle-claim`, { method: "POST", body: "{}" });
      emitDataChanged("claim");
      await loadCases(user);
    } catch (err) {
      alert(err.message);
    }
  });

  card.querySelector(".btn-pain")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      await apiFetch(`/cases/${c.id}/pain`, { method: "POST", body: "{}" });
      emitDataChanged("pain");
      await loadCases(user);
    } catch (err) {
      alert(err.message);
    }
  });

  card.querySelector(".btn-opinion")?.addEventListener("click", (e) => {
    e.stopPropagation();
    navigate("case", { id: c.id });
  });
}

function renderTable(cases, user) {
  const wrap = document.createElement("div");
  wrap.className = "col-span-full overflow-x-auto";
  wrap.innerHTML = `
    <table class="case-table w-full text-sm">
      <thead>
        <tr>
          <th class="text-left p-2 text-[#ffb779]">Topic</th>
          <th class="text-left p-2">Gap</th>
          <th class="text-left p-2">Pain</th>
          <th class="text-left p-2">Domain</th>
          <th class="text-left p-2">State</th>
          <th class="text-left p-2">Source</th>
        </tr>
      </thead>
      <tbody>
        ${cases
          .map(
            (c) => `
          <tr class="case-table__row cursor-pointer hover:bg-[#2a221c]" data-id="${escapeHtml(c.id)}">
            <td class="p-2 text-[#e5e2e1]">${escapeHtml(c.topic)}</td>
            <td class="p-2 text-[#43e2d2]">${c.gap_score ?? "—"}</td>
            <td class="p-2">${c.pain_count ?? 0}</td>
            <td class="p-2">${escapeHtml(c.desk_line || c.domain_label || c.domain || "—")}</td>
            <td class="p-2">${escapeHtml(c.lifecycle_state ?? c.status)}</td>
            <td class="p-2">${escapeHtml(c.source ?? "—")}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
  wrap.querySelectorAll(".case-table__row").forEach((row) => {
    row.addEventListener("click", () => navigate("case", { id: row.dataset.id }));
  });
  return wrap;
}

async function loadCases(user) {
  const container = document.getElementById("cases");
  if (!container) return;
  const gen = ++loadCasesGen;

  let cases = [];
  try {
    const qs = filtersToQuery(currentFilters);
    cases = await apiFetch(`/cases${qs}`);
  } catch (err) {
    if (gen !== loadCasesGen) return;
    container.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
    return;
  }

  if (gen !== loadCasesGen) return;

  if (!cases.length) {
    container.innerHTML = `
      <div class="onboarding-card col-span-full max-w-xl">
        <h3 class="text-lg font-semibold text-[#ffb779] mb-2">Get started</h3>
        <ol class="text-sm text-[#e5e2e1]/75 space-y-2 mb-4 list-decimal list-inside">
          <li>Submit a problem (AI validates your wording)</li>
          <li>Community validates — then it publishes to the Matrix</li>
          <li>Experts add opinion from their desk; teams can watch or pursue a cluster</li>
        </ol>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="btn-primary" data-goto-submit>Submit a case</button>
          <button type="button" class="btn-secondary" data-goto-prospector>Search the web</button>
          <button type="button" class="btn-ghost" data-goto-matrix>View matrix</button>
        </div>
      </div>`;
    container.querySelector("[data-goto-submit]")?.addEventListener("click", () => navigate("submit"));
    container.querySelector("[data-goto-prospector]")?.addEventListener("click", () => navigate("prospector"));
    container.querySelector("[data-goto-matrix]")?.addEventListener("click", () => navigate("matrix"));
    return;
  }

  container.innerHTML = "";
  container.className =
    viewMode === "table"
      ? "col-span-full"
      : "grid gap-4 md:grid-cols-2 xl:grid-cols-3";

  if (viewMode === "table") {
    container.appendChild(renderTable(cases, user));
    return;
  }

  const pending = cases.filter((c) => c.status === "pending");
  const published = cases.filter((c) => c.status === "published");

  if (pending.length) {
    const h = document.createElement("h3");
    h.className = "text-[#ffb779] font-semibold mb-2 col-span-full";
    h.textContent = `Awaiting validation (${pending.length})`;
    container.appendChild(h);
    pending.forEach((c) => container.appendChild(renderCard(c, user)));
  }

  const publishedGroups = currentFilters.domain
    ? [{ id: currentFilters.domain, label: null, cases: published }]
    : groupCasesByDomain(published);

  for (const group of publishedGroups) {
    const h = document.createElement("h3");
    h.className = "text-[#43e2d2] font-semibold mb-2 mt-4 col-span-full";
    h.textContent = group.label
      ? `${group.label} (${group.cases.length})`
      : `Published (${group.cases.length})`;
    container.appendChild(h);
    group.cases.forEach((c) => container.appendChild(renderCard(c, user)));
  }
}
