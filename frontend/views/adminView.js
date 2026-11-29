import { apiFetch } from "../api.js";
import { navigate } from "../router.js";
import { escapeHtml } from "../util.js";
import { emitDataChanged, onDataChanged, debounce } from "../lib/events.js";
import {
  DOMAINS,
  canonicalDomain,
  deskLine,
  domainLabel,
  groupCasesByDomain,
  sensitiveDomain,
} from "/shared/taxonomy.js";

/** @typedef {'desk'|'scrape'|'sensitive'|'flagged'|'all'} StewardFilter */
/** @typedef {'priority'|'newest'|'oldest'|'gap'} StewardSort */

/** @type {StewardFilter} */
let currentFilter = "desk";
/** @type {StewardSort} */
let currentSort = "priority";
let searchQuery = "";
let actionReason = "";
/** @type {string|null} */
let currentDesk = null;
/** @type {Set<string>} */
let selectedIds = new Set();
/** @type {Map<string, object>} */
let caseById = new Map();
let unsubData = null;
/** @type {{ id: string, label: string }[]} */
let roleOptions = [
  { id: "user", label: "Member" },
  { id: "admin", label: "Archive Steward" },
];
let queueUsers = [];
let expertiseClaims = [];
let usersFilter = "all";

const USER_FILTERS = [
  { id: "all", label: "All" },
  { id: "stewards", label: "Stewards" },
  { id: "org", label: "Has org" },
  { id: "checkable", label: "Checkable" },
  { id: "unverified", label: "Unverified" },
];

const FILTERS = [
  { id: "desk", label: "Needs a desk" },
  { id: "scrape", label: "Firehose" },
  { id: "sensitive", label: "Sensitive" },
  { id: "flagged", label: "Flagged" },
  { id: "all", label: "All" },
];
const SORTS = [
  { id: "priority", label: "Priority first" },
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "gap", label: "Highest gap" },
];

/**
 * @param {HTMLElement} container
 * @param {{ section?: string }} [opts]
 */
export async function mount(container, opts = {}) {
  selectedIds = new Set();
  caseById = new Map();
  const section = opts.section || "queue";

  container.innerHTML = `
    <div class="steward">
      <header class="steward-hero steward-hero--compact onboarding-card">
        <h1 class="font-bold text-[#ffb779]">Archive Steward</h1>
        <p class="text-[#e5e2e1]/70 text-sm">
          Classify desks. Confirm org coverage. Firehose stays pending until a desk is set.
        </p>
      </header>
      <div id="admin-msg" class="steward-msg mb-4 text-sm hidden" role="status"></div>
      <div id="steward-section"></div>
    </div>
  `;

  const panel = container.querySelector("#steward-section");
  if (section === "users") {
    await mountUsers(panel);
  } else if (section === "scrape") {
    await mountScrape(panel);
  } else if (section === "expertise") {
    await mountExpertise(panel);
  } else {
    await mountQueue(panel);
  }

  return () => {
    unsubData?.();
    unsubData = null;
  };
}

function showMsg(text, tone = "info") {
  const el = document.getElementById("admin-msg");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("hidden", !text);
  el.classList.toggle("steward-msg--warn", tone === "warn");
  el.classList.toggle("steward-msg--ok", tone === "ok");
}

function escapeAttr(s) {
  return escapeHtml(String(s ?? "")).replace(/"/g, "&quot;");
}

function formatWhen(value) {
  if (!value) return "—";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "—";
  return dt.toLocaleString();
}

function casePriorityLabel(c) {
  if (c.flagged) return "Flagged";
  if (c.needs_desk) return "Needs a desk";
  if (
    c.status === "pending" &&
    ["hackernews", "reddit", "ingest", "scrape"].includes(
      String(c.source || "").toLowerCase()
    )
  ) {
    return "Firehose triage";
  }
  if (
    c.status === "pending" &&
    (sensitiveDomain(c.domain) || sensitiveDomain(c.domain_secondary))
  ) {
    return "Sensitive review";
  }
  if (c.status === "pending") return "Needs publish";
  if (c.claimed_by) return "Pursued follow-up";
  if (c.status === "archived") return "Hidden";
  return "Routine";
}

/* ─── Queue ─────────────────────────────────────────────── */

async function mountQueue(panel) {
  panel.innerHTML = `
    <section id="steward-pulse" class="metrics-row mb-6" aria-live="polite"></section>
    <section id="steward-context" class="steward-context mb-6 hidden"></section>

    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-semibold text-[#ffb779]">Desk queue</h2>
      <button type="button" id="steward-refresh" class="btn-ghost text-sm">Refresh</button>
    </div>

    <div class="steward-toolbar mb-4">
      <div>
        <label class="steward-search-label" for="steward-search">Search archive</label>
        <input id="steward-search" type="search" class="steward-search" placeholder="Topic, desk, discipline, id…" value="${escapeAttr(searchQuery)}" />
      </div>
      <div>
        <label class="steward-search-label" for="steward-sort">Queue order</label>
        <select id="steward-sort" class="steward-field">
          ${SORTS.map((s) => `<option value="${s.id}"${s.id === currentSort ? " selected" : ""}>${escapeHtml(s.label)}</option>`).join("")}
        </select>
      </div>
    </div>

    <div id="steward-filters" class="steward-filters mb-3" role="tablist"></div>
    <div id="steward-opsbar" class="steward-opsbar mb-4">
      <div class="steward-opsbar__row">
        <div>
          <label class="steward-search-label" for="steward-action-reason">Audit reason</label>
          <input id="steward-action-reason" type="text" class="steward-field" maxlength="500" placeholder="Optional reason applied to steward actions…" value="${escapeAttr(actionReason)}" />
        </div>
        <div id="steward-results-meta" class="steward-results-meta text-xs"></div>
      </div>
    </div>
    <div id="steward-bulk" class="steward-bulk mb-4 hidden"></div>
    <div id="admin-list" class="steward-list space-y-3">Loading archive…</div>
  `;

  renderFilterBar();
  document.getElementById("steward-refresh")?.addEventListener("click", () =>
    refreshQueue()
  );
  const searchEl = document.getElementById("steward-search");
  const sortEl = document.getElementById("steward-sort");
  const reasonEl = document.getElementById("steward-action-reason");
  const onSearch = debounce(() => {
    searchQuery = searchEl?.value?.trim() || "";
    loadQueue();
  }, 250);
  searchEl?.addEventListener("input", onSearch);
  sortEl?.addEventListener("change", () => {
    currentSort = /** @type {StewardSort} */ (sortEl.value || "priority");
    loadQueue();
  });
  reasonEl?.addEventListener("input", () => {
    actionReason = reasonEl.value.trim();
  });

  unsubData?.();
  unsubData = onDataChanged(debounce(() => refreshQueue(), 300));
  await refreshQueue();
}

function renderFilterBar() {
  const el = document.getElementById("steward-filters");
  if (!el) return;
  el.innerHTML = FILTERS.map(
    (f) => `
    <button type="button" role="tab" data-filter="${f.id}"
      class="steward-filter${f.id === currentFilter ? " is-active" : ""}"
      aria-selected="${f.id === currentFilter}">
      ${escapeHtml(f.label)}
    </button>`
  ).join("");
  el.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = /** @type {StewardFilter} */ (btn.dataset.filter || "all");
      selectedIds.clear();
      renderFilterBar();
      renderBulkBar();
      loadQueue();
    });
  });
}

function renderBulkBar() {
  const el = document.getElementById("steward-bulk");
  if (!el) return;
  if (!selectedIds.size) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  el.classList.remove("hidden");
  el.innerHTML = `
    <span class="steward-bulk__count">${selectedIds.size} selected</span>
    ${
      currentFilter === "desk" || currentFilter === "scrape"
        ? ""
        : `<button type="button" data-bulk="publish" class="btn-primary text-sm">Bulk publish</button>`
    }
    <button type="button" data-bulk="hide" class="btn-ghost text-sm">Bulk hide</button>
    <button type="button" data-bulk="restore" class="btn-secondary text-sm">Bulk restore</button>
    <button type="button" data-bulk="clear" class="btn-ghost text-sm">Clear</button>
  `;
  el.querySelectorAll("[data-bulk]").forEach((btn) => {
    btn.addEventListener("click", () => onBulk(btn.dataset.bulk));
  });
}

async function refreshQueue() {
  await Promise.all([loadPulseContext(), loadQueue()]);
}

async function loadPulseContext() {
  const pulse = document.getElementById("steward-pulse");
  const ctx = document.getElementById("steward-context");
  if (!pulse) return;
  try {
    const [{ summary }, ingestion, health] = await Promise.all([
      apiFetch(`/admin/cases?filter=all`),
      apiFetch("/ingestion/status").catch(() => ({ lastRun: null })),
      fetch("/health").then((r) => r.json()).catch(() => null),
    ]);
    const s = summary || {};
    pulse.innerHTML = `
      <div class="metrics-row__inner">
        <span class="metrics-pill metrics-pill--domain">${s.scrapePending ?? 0} firehose awaiting</span>
        <span class="metrics-pill">${s.needsDesk ?? 0} needs a desk</span>
        <span class="metrics-pill">${s.sensitive ?? 0} sensitive</span>
        <span class="metrics-pill">${s.flagged ?? 0} flagged</span>
      </div>`;
    if (ctx) {
      const run = ingestion?.lastRun;
      const when = run?.finished_at || run?.started_at;
      ctx.classList.remove("hidden");
      ctx.innerHTML = `
        <p class="text-sm text-[#e5e2e1]/60">
          Store <strong class="text-[#43e2d2]">${escapeHtml(health?.store || "—")}</strong>
          · Gemini <strong class="text-[#43e2d2]">${escapeHtml(String(health?.gemini?.status || "—"))}</strong>
          · Last ingest ${when ? escapeHtml(new Date(when).toLocaleString()) : "—"}
        </p>`;
    }
  } catch (err) {
    pulse.innerHTML = `<p class="text-sm text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

async function loadQueue() {
  const list = document.getElementById("admin-list");
  const meta = document.getElementById("steward-results-meta");
  if (!list) return;
  try {
    const qs = new URLSearchParams({
      filter: currentFilter,
      sort: currentSort,
    });
    if (searchQuery) qs.set("q", searchQuery);
    if (currentDesk) qs.set("domain", currentDesk);
    const { cases, summary } = await apiFetch(`/admin/cases?${qs}`);
    caseById = new Map((cases || []).map((c) => [c.id, c]));
    selectedIds = new Set([...selectedIds].filter((id) => caseById.has(id)));
    renderBulkBar();
    if (meta) {
      meta.innerHTML = `
        <span>${cases?.length ?? 0} shown</span>
        <span> · ${summary?.total ?? 0} total</span>
        <span> · ${selectedIds.size} selected</span>
      `;
    }
    if (!cases?.length) {
      list.innerHTML = `
        <div class="onboarding-card max-w-xl">
          <h3 class="text-lg font-semibold text-[#ffb779] mb-2">Queue clear</h3>
          <p class="text-sm text-[#e5e2e1]/70">${summary?.total ?? 0} cases in moderation scope</p>
        </div>`;
      return;
    }
    list.innerHTML = currentDesk
      ? cases.map(renderCard).join("")
      : groupCasesByDomain(cases)
          .map(
            (g) => `
        <h3 class="steward-desk-heading">${escapeHtml(g.label)} (${g.cases.length})</h3>
        ${g.cases.map(renderCard).join("")}`
          )
          .join("");
    wireCards(list);
  } catch (err) {
    list.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

function coveragePct(c) {
  const v = Number(c.coverage);
  if (Number.isFinite(v) && v > 0) return Math.round(v * 100);
  if (c.has_solution) return 92;
  return 12;
}

function deskOptions(selected) {
  const id = canonicalDomain(selected);
  return `<option value="">—</option>${DOMAINS.map(
    (d) =>
      `<option value="${escapeAttr(d.id)}"${id === d.id ? " selected" : ""}>${escapeHtml(d.label)}</option>`
  ).join("")}`;
}

function disciplineOptions(domainId, selected) {
  const rec = DOMAINS.find((d) => d.id === canonicalDomain(domainId));
  const discs = rec?.disciplines || [];
  return `<option value="">—</option>${discs
    .map(
      (d) =>
        `<option value="${escapeAttr(d.id)}"${d.id === selected ? " selected" : ""}>${escapeHtml(d.label)}</option>`
    )
    .join("")}`;
}

function xpChip(status) {
  const s = String(status || "unverified");
  return `<span class="steward-chip">${escapeHtml(s)}</span>`;
}

function opinionBlocks(c) {
  const solves = c.solves || [];
  const orgServed = solves.filter(
    (s) => s.stance === "already_served" && s.capacity === "org"
  );
  const accepted = solves.filter((s) => s.accepted);
  const shown = [];
  for (const s of orgServed) {
    shown.push(`
      <div class="steward-solve">
        <p class="text-xs text-[#43e2d2]/80 mb-1">In-market brief · ${escapeHtml(s.affiliation_org || "Org")} ${xpChip(s.expertise_status)}</p>
        <p class="text-sm text-[#e5e2e1]/85">${escapeHtml(s.solve_text || "")}</p>
      </div>`);
  }
  for (const s of accepted) {
    if (orgServed.some((o) => o.id === s.id)) continue;
    shown.push(`
      <div class="steward-solve" data-solve-id="${escapeHtml(s.id)}">
        <p class="text-xs text-[#e5e2e1]/55 mb-1">Legacy accepted coverage</p>
        <p class="text-sm text-[#e5e2e1]/85 mb-2">${escapeHtml(s.solve_text || "")}</p>
        <button type="button" data-act="unaccept-solve" class="btn-ghost text-sm">Clear coverage mark</button>
      </div>`);
  }
  if (!shown.length) return "";
  return `<div class="steward-solves mb-3">${shown.join("")}</div>`;
}

function renderCard(c) {
  const pending = c.status === "pending";
  const archived = c.status === "archived";
  const claimed = Boolean(c.claimed_by);
  const flagged = Boolean(c.flagged);
  const covered = Boolean(c.has_solution);
  const sensitive =
    sensitiveDomain(c.domain) || sensitiveDomain(c.domain_secondary);
  const scrape = ["hackernews", "reddit", "ingest", "scrape"].includes(
    String(c.source || "").toLowerCase()
  );
  const toneClass = archived
    ? "steward-card--archived"
    : flagged
      ? "steward-card--flagged"
      : pending
        ? "steward-card--pending"
        : claimed
          ? "steward-card--claimed"
          : "steward-card--published";
  const checked = selectedIds.has(c.id) ? "checked" : "";
  const priority = casePriorityLabel(c);
  const createdAt = formatWhen(c.created_at);
  const desk = c.desk_line || deskLine(c);
  const deskId = canonicalDomain(c.domain) || "";

  return `
    <article class="steward-card ${toneClass}" data-id="${escapeHtml(c.id)}" data-topic="${escapeHtml(c.topic || "")}">
      <div class="flex flex-wrap justify-between gap-2 mb-2">
        <label class="steward-select">
          <input type="checkbox" data-select ${checked} aria-label="Select case" />
          <div>
            <p class="steward-priority text-xs">${escapeHtml(priority)}</p>
            <h3 class="font-semibold text-[#ffb779] text-lg">${escapeHtml(c.topic)}</h3>
            <p class="steward-desk-line text-xs">${escapeHtml(desk)}</p>
          </div>
        </label>
        <div class="flex flex-wrap gap-2 text-xs items-center">
          <span class="steward-chip steward-chip--status">${escapeHtml(c.status)}</span>
          ${flagged ? `<span class="steward-chip steward-chip--flag">flagged</span>` : ""}
          ${scrape ? `<span class="steward-chip">firehose</span>` : ""}
          ${sensitive ? `<span class="steward-chip steward-chip--sensitive">sensitive</span>` : ""}
          ${claimed ? `<span class="steward-chip steward-chip--claim">pursued</span>` : ""}
          ${covered ? `<span class="steward-chip steward-chip--covered">covered</span>` : ""}
        </div>
      </div>
      <div class="steward-classify">
        <div>
          <label class="steward-field-label">Desk</label>
          <select data-inline="domain" class="steward-field">${deskOptions(deskId)}</select>
        </div>
        <div>
          <label class="steward-field-label">Discipline</label>
          <select data-inline="discipline" class="steward-field">${disciplineOptions(deskId, c.discipline)}</select>
        </div>
      </div>
      <p class="text-sm text-[#e5e2e1]/75 mb-3">${escapeHtml(c.summary || "")}</p>
      ${
        c.disclaimer
          ? `<p class="steward-disclaimer text-xs mb-3">${escapeHtml(c.disclaimer)}</p>`
          : ""
      }
      ${
        flagged && c.flag_reason
          ? `<p class="steward-flag-reason text-xs mb-3">Flag · ${escapeHtml(c.flag_reason)}</p>`
          : ""
      }
      <div class="steward-meta text-xs text-[#e5e2e1]/50 mb-3">
        <span>Source · ${escapeHtml(c.source || "user")}</span>
        <span>Desk · ${escapeHtml(domainLabel(c.domain))}</span>
        <span>Gap · ${c.gap_score ?? "—"}</span>
        <span>Coverage · ${coveragePct(c)}%</span>
        <span>Opinions · ${c.solve_count ?? (c.solves || []).length}</span>
        <span>Watching · ${c.watch_count ?? 0}</span>
        <span>Created · ${escapeHtml(createdAt)}</span>
        ${
          pending
            ? `<span>Confirms · ${c.confirmation_count ?? 0}/${c.confirmations_required ?? 5}</span>`
            : ""
        }
      </div>
      ${opinionBlocks(c)}
      <div class="flex flex-wrap gap-2 admin-actions mb-2">
        ${pending ? `<button type="button" data-act="publish" class="btn-primary text-sm">Publish</button>` : ""}
        ${!flagged ? `<button type="button" data-act="flag" class="btn-ghost text-sm">Flag</button>` : `<button type="button" data-act="unflag" class="btn-secondary text-sm">Clear flag</button>`}
        ${!archived ? `<button type="button" data-act="hide" class="btn-ghost text-sm">Hide</button>` : ""}
        ${archived ? `<button type="button" data-act="restore" class="btn-secondary text-sm">Restore</button>` : ""}
        ${claimed ? `<button type="button" data-act="unclaim" class="btn-ghost text-sm">Release pursue</button>` : ""}
        <button type="button" data-act="toggle-repair" class="btn-ghost text-sm">Repair</button>
        <button type="button" data-act="toggle-audit" class="btn-ghost text-sm">Audit</button>
        <button type="button" data-act="toggle-inspect" class="btn-ghost text-sm">Inspect</button>
      </div>
      <div class="steward-inspect hidden" data-panel="inspect">
        <p class="text-sm text-[#e5e2e1]/80 mb-2">${escapeHtml(c.summary || "")}</p>
        <p class="text-xs text-[#e5e2e1]/50 mb-2">
          ${escapeHtml(desk)} · coverage ${coveragePct(c)}% · ${escapeHtml(c.source || "user")}
        </p>
        ${
          Array.isArray(c.permalinks) && c.permalinks.length
            ? `<p class="text-xs text-[#e5e2e1]/45 mb-2">${c.permalinks.length} source link${c.permalinks.length === 1 ? "" : "s"}</p>`
            : ""
        }
        ${opinionBlocks(c) || `<p class="text-xs text-[#e5e2e1]/45">No org briefs yet.</p>`}
        ${
          c.disclaimer
            ? `<p class="steward-disclaimer text-xs mt-2">${escapeHtml(c.disclaimer)}</p>`
            : ""
        }
        <button type="button" data-act="open" class="btn-ghost text-sm mt-2">Open community view</button>
      </div>
      <div class="steward-repair hidden" data-panel="repair">
        <label class="steward-field-label">Reason (audit)</label>
        <input type="text" data-field="reason" class="steward-field" placeholder="Why this action…" maxlength="500" />
        <label class="steward-field-label">Topic</label>
        <input type="text" data-field="topic" class="steward-field" value="${escapeAttr(c.topic || "")}" />
        <label class="steward-field-label">Summary</label>
        <textarea data-field="summary" class="steward-field steward-field--area" rows="3">${escapeHtml(c.summary || "")}</textarea>
        <div class="steward-repair-row">
          <div>
            <label class="steward-field-label">Desk</label>
            <select data-field="domain" class="steward-field">${deskOptions(deskId)}</select>
          </div>
          <div>
            <label class="steward-field-label">Discipline</label>
            <select data-field="discipline" class="steward-field">${disciplineOptions(deskId, c.discipline)}</select>
          </div>
        </div>
        <div class="steward-repair-row">
          <div>
            <label class="steward-field-label">Secondary desk</label>
            <select data-field="domain_secondary" class="steward-field">${deskOptions(c.domain_secondary)}</select>
          </div>
          <div>
            <label class="steward-field-label">Category</label>
            <input type="text" data-field="category" class="steward-field" value="${escapeAttr(c.category || "")}" />
          </div>
        </div>
        <label class="steward-field-label">CTA text</label>
        <input type="text" data-field="cta_text" class="steward-field" value="${escapeAttr(c.cta_text || "")}" />
        <div class="flex flex-wrap gap-2 mt-3">
          <button type="button" data-act="save-edit" class="btn-primary text-sm">Save edits</button>
        </div>
        <div class="steward-merge mt-4">
          <label class="steward-field-label">Merge into (keep target id)</label>
          <div class="steward-repair-row">
            <input type="text" data-field="intoCaseId" class="steward-field" placeholder="Target case UUID" list="steward-merge-opts-${escapeAttr(c.id)}" />
            <button type="button" data-act="merge" class="btn-ghost text-sm">Merge &amp; archive</button>
          </div>
          <datalist id="steward-merge-opts-${escapeAttr(c.id)}">
            ${[...caseById.values()]
              .filter((o) => o.id !== c.id && o.status !== "archived")
              .slice(0, 40)
              .map(
                (o) =>
                  `<option value="${escapeAttr(o.id)}">${escapeHtml(o.topic || o.id)}</option>`
              )
              .join("")}
          </datalist>
        </div>
      </div>
      <div class="steward-audit hidden" data-panel="audit"><p class="text-xs text-[#e5e2e1]/45">Loading audit…</p></div>
    </article>`;
}

function wireCards(list) {
  list.querySelectorAll("article").forEach((article) => {
    article.querySelector("[data-select]")?.addEventListener("change", (e) => {
      const id = article.dataset.id;
      if (e.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      renderBulkBar();
    });
    article.querySelector('[data-field="domain"]')?.addEventListener("change", (e) => {
      const disc = article.querySelector('[data-field="discipline"]');
      if (disc) disc.innerHTML = disciplineOptions(e.target.value, "");
    });
    article.querySelector('[data-inline="domain"]')?.addEventListener("change", (e) => {
      const disc = article.querySelector('[data-inline="discipline"]');
      if (disc) disc.innerHTML = disciplineOptions(e.target.value, "");
      void saveInlineDesk(article);
    });
    article.querySelector('[data-inline="discipline"]')?.addEventListener("change", () => {
      void saveInlineDesk(article);
    });
    article.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act;
        const id = article.dataset.id;
        const topic = article.dataset.topic;
        if (act === "toggle-repair") {
          article.querySelector('[data-panel="repair"]')?.classList.toggle("hidden");
          return;
        }
        if (act === "toggle-inspect") {
          article.querySelector('[data-panel="inspect"]')?.classList.toggle("hidden");
          return;
        }
        if (act === "toggle-audit") {
          const panel = article.querySelector('[data-panel="audit"]');
          panel?.classList.toggle("hidden");
          if (panel && !panel.dataset.loaded) void loadAudit(id, panel);
          return;
        }
        if (act === "unaccept-solve") {
          const solveId = btn.closest("[data-solve-id]")?.dataset.solveId;
          void onAction(id, act, topic, article, { solveId });
          return;
        }
        void onAction(id, act, topic, article);
      });
    });
  });
}

function readRepair(article) {
  const get = (name) =>
    article.querySelector(`[data-field="${name}"]`)?.value?.trim() || "";
  return {
    reason: get("reason"),
    topic: get("topic"),
    summary: get("summary"),
    domain: get("domain"),
    domain_secondary: get("domain_secondary"),
    discipline: get("discipline"),
    category: get("category"),
    cta_text: get("cta_text"),
    intoCaseId: get("intoCaseId"),
  };
}

async function loadAudit(id, panel) {
  try {
    const events = await apiFetch(`/admin/cases/${id}/events?limit=15`);
    panel.dataset.loaded = "1";
    if (!events?.length) {
      panel.innerHTML = `<p class="text-xs text-[#e5e2e1]/45">No audit events yet.</p>`;
      return;
    }
    panel.innerHTML = `
      <ul class="steward-audit-list">
        ${events
          .map((e) => {
            const when = e.created_at ? new Date(e.created_at).toLocaleString() : "";
            const reason = e.metadata?.reason
              ? ` — ${escapeHtml(e.metadata.reason)}`
              : "";
            return `<li><strong>${escapeHtml(e.event_type || "event")}</strong>
              <span class="steward-audit-when">${escapeHtml(when)}</span>${reason}</li>`;
          })
          .join("")}
      </ul>`;
  } catch (err) {
    panel.innerHTML = `<p class="text-xs text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

async function onBulk(action) {
  if (action === "clear") {
    selectedIds.clear();
    renderBulkBar();
    await loadQueue();
    return;
  }
  const n = selectedIds.size;
  if (!n) {
    showMsg("Select at least one case first.", "warn");
    return;
  }
  if (
    !window.confirm(
      `Apply bulk “${action}” to ${n} case${n === 1 ? "" : "s"}? This cannot be undone from this screen.`
    )
  ) {
    return;
  }
  try {
    const result = await apiFetch("/admin/cases/bulk", {
      method: "POST",
      body: JSON.stringify({
        action,
        ids: [...selectedIds],
        reason: actionReason || undefined,
      }),
    });
    selectedIds.clear();
    emitDataChanged("admin");
    showMsg(
      `Bulk ${action}: ${result.ok} ok${result.failed ? `, ${result.failed} failed` : ""}`,
      result.failed ? "warn" : "ok"
    );
    await refreshQueue();
  } catch (err) {
    showMsg(err.message, "warn");
  }
}

async function saveInlineDesk(article) {
  const id = article.dataset.id;
  const domain = article.querySelector('[data-inline="domain"]')?.value;
  const discipline = article.querySelector('[data-inline="discipline"]')?.value;
  if (!id || !domain) {
    showMsg("Pick a desk before saving.", "warn");
    return;
  }
  try {
    await apiFetch(`/admin/cases/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        domain,
        discipline: discipline || undefined,
        reason: actionReason || "desk classify",
      }),
    });
    emitDataChanged("admin");
    showMsg(`Desk set to ${domainLabel(domain)}`, "ok");
    await refreshQueue();
  } catch (err) {
    showMsg(err.message, "warn");
  }
}

async function onAction(id, act, topic, article, extra = {}) {
  showMsg("");
  const repair = article ? readRepair(article) : {};
  try {
    if (act === "open") {
      navigate("case", { id });
      return;
    }
    if (act === "hide") {
      if (!window.confirm(`Hide “${topic || "this case"}”?`)) return;
    }
    if (act === "publish") {
      if (!window.confirm(`Publish “${topic || "this case"}” to the matrix?`)) return;
    }
    if (act === "restore") {
      if (!window.confirm(`Restore “${topic || "this case"}”?`)) return;
    }
    if (act === "unclaim") {
      if (!window.confirm(`Release pursue on “${topic || "this case"}”?`)) return;
    }
    if (act === "flag") {
      await apiFetch(`/admin/cases/${id}/flag`, {
        method: "POST",
        body: JSON.stringify({
          reason: repair.reason || actionReason || undefined,
        }),
      });
      emitDataChanged("admin");
      showMsg("Case flagged — hidden from community matrix", "ok");
      await refreshQueue();
      return;
    }
    if (act === "unflag") {
      await apiFetch(`/admin/cases/${id}/unflag`, {
        method: "POST",
        body: JSON.stringify({
          reason: repair.reason || actionReason || undefined,
        }),
      });
      emitDataChanged("admin");
      showMsg("Flag cleared", "ok");
      await refreshQueue();
      return;
    }
    if (act === "merge") {
      if (!repair.intoCaseId) {
        showMsg("Enter the target case id to merge into.", "warn");
        return;
      }
      if (!window.confirm(`Merge into ${repair.intoCaseId}?`)) return;
      await apiFetch(`/admin/cases/${id}/merge`, {
        method: "POST",
        body: JSON.stringify({
          intoCaseId: repair.intoCaseId,
          reason: repair.reason || actionReason || undefined,
        }),
      });
      emitDataChanged("admin");
      showMsg("Merged into target case", "ok");
      await refreshQueue();
      return;
    }
    if (act === "save-edit") {
      await apiFetch(`/admin/cases/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          topic: repair.topic,
          summary: repair.summary,
          domain: repair.domain,
          domain_secondary: repair.domain_secondary,
          discipline: repair.discipline,
          category: repair.category,
          cta_text: repair.cta_text,
          reason: repair.reason || actionReason || undefined,
        }),
      });
      emitDataChanged("admin");
      showMsg("Case fields updated", "ok");
      await refreshQueue();
      return;
    }
    if (act === "unaccept-solve") {
      await apiFetch(`/admin/solves/${extra.solveId}/unaccept`, {
        method: "POST",
        body: JSON.stringify({
          reason: repair.reason || actionReason || undefined,
        }),
      });
      emitDataChanged("admin");
      showMsg("Coverage mark cleared", "ok");
      await refreshQueue();
      return;
    }

    const path =
      act === "publish"
        ? `/admin/cases/${id}/publish`
        : act === "hide"
          ? `/admin/cases/${id}/hide`
          : act === "restore"
            ? `/admin/cases/${id}/restore`
            : act === "unclaim"
              ? `/admin/cases/${id}/unclaim`
              : null;
    if (!path) return;
    await apiFetch(path, {
      method: "POST",
      body: JSON.stringify({
        reason: repair.reason || actionReason || undefined,
      }),
    });
    emitDataChanged("admin");
    showMsg(
      ({
        publish: "Published",
        hide: "Hidden",
        restore: "Restored",
        unclaim: "Pursue released",
      })[act] || act,
      "ok"
    );
    await refreshQueue();
  } catch (err) {
    showMsg(err.message, "warn");
  }
}

/* ─── Users ─────────────────────────────────────────────── */

async function mountUsers(panel) {
  panel.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-semibold text-[#ffb779]">People</h2>
      <button type="button" id="users-refresh" class="btn-ghost text-sm">Refresh</button>
    </div>
    <p class="text-sm text-[#e5e2e1]/60 mb-4 max-w-2xl">
      Who can enter the steward desk. Expertise confirm stays on Expertise — this list only sets Member or Archive Steward.
    </p>
    <div class="steward-toolbar mb-3">
      <div>
        <label class="steward-search-label" for="users-search">Search</label>
        <input id="users-search" type="search" class="steward-search" placeholder="Org, email, desk…" />
      </div>
    </div>
    <div id="users-filters" class="steward-filters mb-4" role="tablist"></div>
    <div id="users-list" class="steward-users">Loading people…</div>
  `;
  document.getElementById("users-refresh")?.addEventListener("click", () =>
    loadUsers()
  );
  document.getElementById("users-search")?.addEventListener(
    "input",
    debounce(() => renderUsers(), 150)
  );
  renderUserFilters();
  await loadUsers();
}

function renderUserFilters() {
  const el = document.getElementById("users-filters");
  if (!el) return;
  el.innerHTML = USER_FILTERS.map(
    (f) => `
    <button type="button" role="tab" data-user-filter="${f.id}"
      class="steward-filter${f.id === usersFilter ? " is-active" : ""}"
      aria-selected="${f.id === usersFilter}">
      ${escapeHtml(f.label)}
    </button>`
  ).join("");
  el.querySelectorAll("[data-user-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      usersFilter = btn.dataset.userFilter || "all";
      renderUserFilters();
      renderUsers();
    });
  });
}

function normalizeRoleOptions(roles) {
  const ids = new Set(
    (roles || [])
      .map((r) => (typeof r === "string" ? r : r?.id))
      .filter((id) => id === "user" || id === "admin")
  );
  if (!ids.size) {
    ids.add("user");
    ids.add("admin");
  }
  return [
    ids.has("user") ? { id: "user", label: "Member" } : null,
    ids.has("admin") ? { id: "admin", label: "Archive Steward" } : null,
  ].filter(Boolean);
}

function memberDisplayName(u) {
  return u.organization || u.username || (u.email || "").split("@")[0] || u.id;
}

function deskDisplay(u) {
  const id = canonicalDomain(u.expertise_domain);
  return id ? domainLabel(id) : "no desk";
}

async function loadUsers() {
  const list = document.getElementById("users-list");
  if (!list) return;
  try {
    const { users, roles } = await apiFetch("/admin/users");
    roleOptions = normalizeRoleOptions(roles);
    queueUsers = users || [];
    renderUsers();
  } catch (err) {
    list.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

function renderUsers() {
  const list = document.getElementById("users-list");
  if (!list) return;
  const term =
    document.getElementById("users-search")?.value?.trim().toLowerCase() || "";
  let users = queueUsers;
  if (usersFilter === "stewards") {
    users = users.filter((u) => u.role === "admin");
  } else if (usersFilter === "org") {
    users = users.filter((u) => Boolean(u.organization));
  } else if (usersFilter === "checkable") {
    users = users.filter(
      (u) => u.expertise_status === "checkable" || u.expertise_status === "confirmed"
    );
  } else if (usersFilter === "unverified") {
    users = users.filter((u) => (u.expertise_status || "unverified") === "unverified");
  }
  if (term) {
    users = users.filter((u) =>
      [
        u.email,
        u.username,
        u.id,
        u.role,
        u.role_label,
        u.organization,
        u.title,
        u.expertise_status,
        deskDisplay(u),
      ]
        .map((v) => String(v || "").toLowerCase())
        .join(" ")
        .includes(term)
    );
  }
  if (!users.length) {
    list.innerHTML = `<p class="text-sm text-[#e5e2e1]/55">No matching people.</p>`;
    return;
  }
  list.innerHTML = `
      <div class="steward-user-table">
        ${users
          .map((u) => {
            const roleId = u.role === "admin" ? "admin" : "user";
            const roleSelect = roleOptions
              .map(
                (r) =>
                  `<option value="${escapeAttr(r.id)}"${roleId === r.id ? " selected" : ""}>${escapeHtml(r.label)}</option>`
              )
              .join("");
            const xp = u.expertise_status || "unverified";
            return `
          <article class="steward-user-row" data-user-id="${escapeAttr(u.id)}" data-current-role="${escapeAttr(roleId)}">
            <div>
              <p class="steward-user-name">${escapeHtml(memberDisplayName(u))}</p>
              <p class="steward-user-meta text-xs">
                ${u.disabled ? "<span class='steward-chip steward-chip--flag'>disabled</span> " : ""}
                ${
                  roleId === "admin"
                    ? `<span class="steward-chip">steward</span> `
                    : ""
                }
                <span class="steward-chip">${escapeHtml(xp)}</span>
                ${escapeHtml(u.title || "no title")} · ${escapeHtml(deskDisplay(u))}
              </p>
              <p class="steward-user-email">${escapeHtml(u.email || u.id)}</p>
            </div>
            <div class="steward-user-actions">
              <select data-role class="steward-field steward-field--compact" aria-label="Workspace">${roleSelect}</select>
              <button type="button" data-act="save-role" class="btn-primary text-sm">Save</button>
              <button type="button" data-act="toggle-disable" class="btn-ghost text-sm">
                ${u.disabled ? "Enable" : "Disable"}
              </button>
            </div>
          </article>`;
          })
          .join("")}
      </div>`;

  list.querySelectorAll(".steward-user-row").forEach((row) => {
    const id = row.dataset.userId;
    row.querySelector('[data-act="save-role"]')?.addEventListener("click", async () => {
      const role = row.querySelector("[data-role]")?.value;
      const current = row.dataset.currentRole;
      if (role === "admin" && current !== "admin") {
        if (
          !window.confirm(
            "Promote this account to Archive Steward? They will see Queue, Firehose, and Expertise."
          )
        ) {
          return;
        }
      }
      if (role === "user" && current === "admin") {
        if (!window.confirm("Remove Archive Steward access for this account?")) {
          return;
        }
      }
      try {
        await apiFetch(`/admin/users/${id}/role`, {
          method: "POST",
          body: JSON.stringify({ role }),
        });
        showMsg(
          role === "admin" ? "Archive Steward access granted" : "Now a Member",
          "ok"
        );
        await loadUsers();
      } catch (err) {
        showMsg(err.message, "warn");
      }
    });
    row
      .querySelector('[data-act="toggle-disable"]')
      ?.addEventListener("click", async () => {
        const enable = row.querySelector('[data-act="toggle-disable"]')
          ?.textContent === "Enable";
        try {
          await apiFetch(`/admin/users/${id}/disable`, {
            method: "POST",
            body: JSON.stringify({ disabled: !enable }),
          });
          showMsg(enable ? "User enabled" : "User disabled", "ok");
          await loadUsers();
        } catch (err) {
          showMsg(err.message, "warn");
        }
      });
  });
}

/* ─── Expertise ─────────────────────────────────────────── */

async function mountExpertise(panel) {
  panel.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-semibold text-[#ffb779]">Expertise</h2>
      <button type="button" id="xp-refresh" class="btn-ghost text-sm">Refresh</button>
    </div>
    <p class="text-sm text-[#e5e2e1]/60 mb-4 max-w-2xl">
      Confirm or reject org+desk claims. Checkable work-email proofs can close coverage on
      non-sensitive desks. Law and health need a confirm. This is not a license.
    </p>
    <div id="xp-list" class="space-y-3">Loading claims…</div>
  `;
  document.getElementById("xp-refresh")?.addEventListener("click", () =>
    loadExpertise()
  );
  await loadExpertise();
}

async function loadExpertise() {
  const list = document.getElementById("xp-list");
  if (!list) return;
  try {
    const data = await apiFetch("/admin/expertise");
    expertiseClaims = data.claims || [];
    if (!expertiseClaims.length) {
      list.innerHTML = `<p class="text-sm text-[#e5e2e1]/55">No org briefs waiting. Coverage stays open until a checkable or confirmed claim lands.</p>`;
      return;
    }
    list.innerHTML = expertiseClaims
      .map((row) => {
        const desk = domainLabel(row.desk) || "Unspecified desk";
        return `
        <article class="steward-xp-row" data-user="${escapeAttr(row.user_id)}" data-org="${escapeAttr(row.organization)}" data-desk="${escapeAttr(row.desk || "")}">
          <div>
            <p class="font-semibold text-[#ffb779]">${escapeHtml(row.organization)}</p>
            <p class="text-xs text-[#e5e2e1]/55 mt-1">
              ${escapeHtml(row.email || row.user_id?.slice(0, 8) || "member")}
              · ${escapeHtml(row.title || "role n/a")}
              · ${escapeHtml(desk)}
              · ${escapeHtml(row.status)}
              · ${row.already_served || 0} already-served
            </p>
            ${
              row.topics?.length
                ? `<p class="text-xs text-[#e5e2e1]/45 mt-1">${escapeHtml(row.topics.join(" · "))}</p>`
                : ""
            }
            ${
              row.public_profile_url
                ? `<p class="text-xs mt-1"><a class="text-[#43e2d2]" href="${escapeAttr(row.public_profile_url)}" target="_blank" rel="noopener">Public profile</a></p>`
                : ""
            }
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-xp="confirmed" class="btn-primary text-sm">Confirm</button>
            <button type="button" data-xp="rejected" class="btn-ghost text-sm">Reject</button>
          </div>
        </article>`;
      })
      .join("");
    list.querySelectorAll(".steward-xp-row").forEach((row) => {
      row.querySelectorAll("[data-xp]").forEach((btn) => {
        btn.addEventListener("click", () => void onExpertise(row, btn.dataset.xp));
      });
    });
  } catch (err) {
    list.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

async function onExpertise(row, status) {
  const reason =
    status === "rejected"
      ? window.prompt("Reject reason (optional)") || actionReason
      : actionReason;
  try {
    await apiFetch("/admin/expertise", {
      method: "POST",
      body: JSON.stringify({
        userId: row.dataset.user,
        organization: row.dataset.org,
        desk: row.dataset.desk,
        status,
        reason: reason || undefined,
      }),
    });
    emitDataChanged("admin");
    showMsg(status === "confirmed" ? "Org coverage confirmed" : "Claim rejected", "ok");
    await loadExpertise();
  } catch (err) {
    showMsg(err.message, "warn");
  }
}

/* ─── Scraping ──────────────────────────────────────────── */

async function mountScrape(panel) {
  panel.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-xl font-semibold text-[#ffb779]">Firehose ingest</h2>
      <div class="flex gap-2">
        <button type="button" id="scrape-refresh" class="btn-ghost text-sm">Refresh</button>
        <button type="button" id="scrape-run" class="btn-primary text-sm">Run firehose</button>
      </div>
    </div>
    <p class="text-sm text-[#e5e2e1]/60 mb-4 max-w-2xl">
      Steward-only HN/Reddit firehose. Community Prospector searches a specific problem and
      does not run this job.
    </p>
    <div id="scrape-status" class="steward-context mb-4">Loading…</div>
    <h3 class="text-sm font-semibold text-[#ffb779] mb-2">Recent ingest signals</h3>
    <div id="scrape-precase" class="steward-precase">Loading…</div>
  `;

  document.getElementById("scrape-refresh")?.addEventListener("click", () =>
    loadScrape()
  );
  document.getElementById("scrape-run")?.addEventListener("click", async () => {
    const btn = document.getElementById("scrape-run");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Running…";
    }
    try {
      const result = await apiFetch("/admin/scrape/run", {
        method: "POST",
        body: "{}",
      });
      showMsg(
        `Scrape done · promoted ${result.promoted ?? 0} · merged ${result.merged ?? 0} · rejected ${result.rejected ?? 0}`,
        "ok"
      );
      emitDataChanged("admin");
      await loadScrape();
    } catch (err) {
      showMsg(err.message, "warn");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Run firehose";
      }
    }
  });

  await loadScrape();
}

async function loadScrape() {
  const status = document.getElementById("scrape-status");
  const precase = document.getElementById("scrape-precase");
  try {
    const data = await apiFetch("/admin/scrape");
    const run = data.lastRun;
    const when = run?.finished_at || run?.started_at;
    if (status) {
      status.innerHTML = `
        <p class="text-sm text-[#e5e2e1]/70">
          Publish mode <strong class="text-[#43e2d2]">${escapeHtml(data.publishMode || "pending")}</strong>
          · Last run ${when ? escapeHtml(new Date(when).toLocaleString()) : "—"}
          ${
            run
              ? `· scraped ${run.scraped_count ?? 0}, promoted ${run.promoted_count ?? 0}, merged ${run.merged_count ?? 0}, rejected ${run.rejected_count ?? 0}, skipped ${run.skipped_count ?? 0}`
              : ""
          }
        </p>
        <p class="text-xs text-[#e5e2e1]/45 mt-2">
          Mode is <code>SCRAPE_PUBLISH_MODE</code> (pending = community confirm on a desk; auto = immediate matrix).
          New rows still need a desk — repair domain if the classifier missed.
        </p>`;
    }
    const rows = (data.precase || []).slice(0, 40);
    if (precase) {
      if (!rows.length) {
        precase.innerHTML = `<p class="text-sm text-[#e5e2e1]/55">No precase signals yet.</p>`;
      } else {
        precase.innerHTML = `
          <ul class="steward-precase-list">
            ${rows
              .map((p) => {
                const reason = p.rejection_reason
                  ? ` — ${escapeHtml(p.rejection_reason)}`
                  : "";
                const desk = p.predicted_desk || "civic";
                return `<li data-permalink="${escapeAttr(p.permalink || "")}">
                  <div>
                    <span class="steward-chip">${escapeHtml(p.ai_status || "pending")}</span>
                    ${escapeHtml(p.title || "Untitled")}${reason}
                    <p class="text-xs text-[#e5e2e1]/45 mt-1">Predicted desk · ${escapeHtml(domainLabel(desk))}</p>
                  </div>
                  <div class="steward-precase-actions">
                    <select data-desk class="steward-field steward-field--compact">${deskOptions(desk)}</select>
                    <button type="button" data-pre="promote" class="btn-primary text-sm">Promote</button>
                    <button type="button" data-pre="reject" class="btn-ghost text-sm">Reject</button>
                    ${
                      p.case_id
                        ? `<button type="button" data-pre="open" data-case="${escapeAttr(p.case_id)}" class="btn-ghost text-sm">Open pending</button>`
                        : ""
                    }
                  </div>
                </li>`;
              })
              .join("")}
          </ul>`;
        precase.querySelectorAll("[data-pre]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const li = btn.closest("li");
            void onPrecase(
              btn.dataset.pre,
              li?.dataset.permalink,
              li?.querySelector("[data-desk]")?.value,
              btn.dataset.case
            );
          });
        });
      }
    }
  } catch (err) {
    if (status) status.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

async function onPrecase(act, permalink, domain, caseId) {
  try {
    if (act === "open") {
      currentFilter = "all";
      searchQuery = caseId || "";
      navigate("admin", { section: "queue" });
      return;
    }
    if (act === "reject") {
      await apiFetch("/admin/precase/reject", {
        method: "POST",
        body: JSON.stringify({ permalink, reason: actionReason || undefined }),
      });
      showMsg("Signal rejected", "ok");
    } else if (act === "promote") {
      const result = await apiFetch("/admin/precase/promote", {
        method: "POST",
        body: JSON.stringify({
          permalink,
          domain,
          reason: actionReason || undefined,
        }),
      });
      showMsg(
        result.status === "exists"
          ? "Already in the pending queue"
          : `Promoted to ${domainLabel(result.domain || domain)}`,
        "ok"
      );
    }
    emitDataChanged("admin");
    await loadScrape();
  } catch (err) {
    showMsg(err.message, "warn");
  }
}
