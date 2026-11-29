import { apiFetch } from "../api.js";
import { navigate } from "../router.js";
import { escapeHtml } from "../util.js";
import { onDataChanged, debounce, emitDataChanged } from "../lib/events.js";
import { deskCountsFromCases } from "../components/domainDesks.js";
import { canonicalDomain, caseMatchesDesk, domainLabel, DOMAINS } from "/shared/taxonomy.js";
import { readDesk, writeDesk, onDeskChanged } from "../lib/deskPref.js";

const INSET = { top: 28, right: 28, bottom: 28, left: 20 };
const POLL_MS = 60_000;
const MAX_ALL_DESKS = 28;

let resizeHandler = null;
let pollTimer = null;
let prevSnapshot = new Map();
let currentFilters = { domain: readDesk() || null };
let viewSlice = "all";
let selectedId = null;
let lastCases = [];
let didAutoDesk = false;

const QUADRANT_LABELS = {
  urgent_gap: "Urgent gap",
  hidden_gem: "Hidden gem",
  painful_solved: "Painful, covered",
  saturated: "Saturated",
};

function coverageNorm(c) {
  const v = Number(c.coverage);
  if (Number.isFinite(v) && v > 0) return Math.min(Math.max(v, 0.08), 0.96);
  if (c.has_solution || c.lifecycle_state === "green") return 0.92;
  return 0.12;
}

function painNorm(c) {
  return Math.min(Math.max(Number(c.pain_level ?? 0.15), 0.08), 1);
}

function mass(c) {
  const listed = Number(c.cluster_mass);
  if (Number.isFinite(listed) && listed > 0) return listed;
  const sources = Array.isArray(c.permalinks)
    ? Math.max(c.permalinks.length, 1)
    : 1;
  return sources + Number(c.watch_count ?? 0);
}

function bubbleLabel(topic, size) {
  const t = (topic || "Case").trim();
  if (t.length <= 28 || size >= 84) return t;
  const words = t.split(/\s+/).filter(Boolean);
  if (size >= 72) return words.slice(0, 4).join(" ");
  if (size >= 56) return words.slice(0, 3).join(" ");
  return words.slice(0, 2).join(" ") || t.slice(0, 12);
}

function bubbleSize(c) {
  return Math.round(Math.min(88, Math.max(44, 42 + mass(c) * 6)));
}

function allDesksMode() {
  return !currentFilters.domain;
}

function bubbleClass(c) {
  const desk = canonicalDomain(c.domain) || "civic";
  if (allDesksMode()) {
    return `matrix-bubble--desk matrix-bubble-desk--${desk}`;
  }
  const state = (c.lifecycle_state || "grey").toLowerCase();
  const tone =
    c.has_solution || state === "green"
      ? "matrix-bubble--green"
      : state === "orange" || c.claimed_by
        ? "matrix-bubble--orange"
        : "matrix-bubble--grey";
  return `${tone} matrix-bubble-desk--${desk}`;
}

function hashJitter(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = ((h % 360) * Math.PI) / 180;
  const r = 2 + (h % 5);
  return { dx: Math.cos(a) * r, dy: Math.sin(a) * r };
}

function plotMetrics(plotEl) {
  const w = plotEl.clientWidth;
  const h = plotEl.clientHeight;
  return {
    innerW: Math.max(w - INSET.left - INSET.right, 100),
    innerH: Math.max(h - INSET.top - INSET.bottom, 100),
  };
}

function basePosition(c, plotEl) {
  const { innerW, innerH } = plotMetrics(plotEl);
  const size = bubbleSize(c);
  const jitter = hashJitter(c.id);

  let x = INSET.left + coverageNorm(c) * (innerW - size) + jitter.dx;
  let y = INSET.top + (1 - painNorm(c)) * (innerH - size) + jitter.dy;

  x = Math.max(INSET.left, Math.min(x, INSET.left + innerW - size));
  y = Math.max(INSET.top, Math.min(y, INSET.top + innerH - size));

  return { x, y, size, innerW, innerH };
}

function caseSnapshotKey(c) {
  return `${c.pain_count}|${c.lifecycle_state}|${c.gap_score}|${c.coverage}|${c.watch_count}`;
}

function latestOrgNote(c) {
  const org = (c.solves || []).filter((s) => s.capacity === "org");
  if (!org.length) return null;
  const last = org[org.length - 1];
  const stance = String(last.stance || "note").replace(/_/g, " ");
  return `${last.affiliation_org || "Organization"} — ${stance}`;
}

function sourceCount(c) {
  return Array.isArray(c.permalinks) ? c.permalinks.length : 0;
}

function matchesSlice(c) {
  if (viewSlice === "urgent") return c.matrix_quadrant === "urgent_gap";
  if (viewSlice === "pursued") {
    return Boolean(c.claimed_by) || c.lifecycle_state === "orange";
  }
  if (viewSlice === "watched") return Boolean(c.user_watched);
  return true;
}

function applyAutoDesk(cases) {
  if (didAutoDesk || currentFilters.domain || cases.length <= MAX_ALL_DESKS) {
    return cases;
  }
  const counts = deskCountsFromCases(cases);
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (!top?.[0]) return cases;
  didAutoDesk = true;
  currentFilters = { ...currentFilters, domain: top[0] };
  writeDesk(top[0]);
  return cases.filter((c) => canonicalDomain(c.domain) === top[0]);
}

function renderBubble(c, pos, updated) {
  const { x, y, size } = pos;
  const bubble = document.createElement("button");
  bubble.type = "button";
  bubble.setAttribute("data-bubble", "true");
  bubble.setAttribute("data-case-id", c.id);
  const selected = selectedId === c.id ? " is-selected" : "";
  bubble.className = `matrix-bubble ${bubbleClass(c)}${updated ? " bubble-updated" : ""}${selected}`;
  bubble.style.width = `${size}px`;
  bubble.style.height = `${size}px`;
  bubble.style.left = `${x}px`;
  bubble.style.top = `${y}px`;
  bubble.style.zIndex = String(Math.round(2 + mass(c)));

  const fontSize = Math.max(0.58, Math.min(0.74, size / 118));
  const label = bubbleLabel(c.topic, size);
  bubble.innerHTML = `<span class="matrix-bubble__text" style="font-size:${fontSize}rem">${escapeHtml(label)}</span>`;
  const desk = c.desk_line || domainLabel(c.domain);
  const cov = Math.round(coverageNorm(c) * 100);
  bubble.title = [
    c.topic,
    desk,
    `Demand ${c.pain_count ?? 0} · Coverage ${cov}% · Gap ${c.gap_score ?? "—"}`,
    `${sourceCount(c)} sources · ${c.watch_count ?? 0} watching`,
  ].join("\n");
  bubble.addEventListener("click", (e) => {
    e.stopPropagation();
    selectCase(c.id);
  });
  if (updated) {
    setTimeout(() => bubble.classList.remove("bubble-updated"), 1000);
  }
  return bubble;
}

function highlightSelected() {
  document.querySelectorAll("[data-bubble]").forEach((el) => {
    el.classList.toggle("is-selected", el.getAttribute("data-case-id") === selectedId);
  });
}

function selectCase(id) {
  selectedId = id;
  highlightSelected();
  renderInspector();
}

function renderLegend() {
  const items = document.getElementById("matrix-legend-items");
  if (!items) return;
  if (allDesksMode()) {
    items.innerHTML = `
      <div class="matrix-legend__desks">
        ${DOMAINS.map(
          (d) => `
          <span class="matrix-legend__desk">
            <span class="legend-dot legend-dot--desk legend-dot-desk--${escapeHtml(d.id)}"></span>
            ${escapeHtml(d.label)}
          </span>`
        ).join("")}
      </div>
      <p class="matrix-legend__hint">Color is desk. Pick one to plot Unwatched / Pursued / Covered.</p>`;
    return;
  }
  items.innerHTML = `
    <div class="matrix-legend__item">
      <div class="matrix-legend__item-head">
        <span class="legend-dot legend-dot--grey"></span>
        Unwatched gap
      </div>
      <p>Demand is on the plot. Nobody has claimed in-market coverage yet.</p>
    </div>
    <div class="matrix-legend__item">
      <div class="matrix-legend__item-head">
        <span class="legend-dot legend-dot--orange"></span>
        Pursued
      </div>
      <p>A team is building against this cluster. That is not the same as covered.</p>
    </div>
    <div class="matrix-legend__item">
      <div class="matrix-legend__item-head">
        <span class="legend-dot legend-dot--green"></span>
        Covered in-market
      </div>
      <p>Green or an org “already served” brief. Expert notes do not move this.</p>
    </div>`;
}

function renderInspector() {
  const el = document.getElementById("matrix-inspector");
  if (!el) return;
  const c = lastCases.find((row) => row.id === selectedId);
  if (!c) {
    el.innerHTML = `
      <p class="matrix-inspector__kicker">Inspector</p>
      <p class="matrix-inspector__empty">Click a cluster. Position is demand vs in-market coverage — overlap is real, not jitter.</p>`;
    return;
  }
  const cov = Math.round(coverageNorm(c) * 100);
  const org = latestOrgNote(c);
  const quad = QUADRANT_LABELS[c.matrix_quadrant] || "Unplotted";
  el.innerHTML = `
    <p class="matrix-inspector__kicker">${escapeHtml(c.desk_line || domainLabel(c.domain))}</p>
    <h3 class="matrix-inspector__title">${escapeHtml(c.topic)}</h3>
    <p class="matrix-inspector__meta">${escapeHtml(quad)} · gap ${c.gap_score ?? "—"}</p>
    <dl class="matrix-inspector__stats">
      <div><dt>Demand</dt><dd>${c.pain_count ?? 0}</dd></div>
      <div><dt>Coverage</dt><dd>${cov}%</dd></div>
      <div><dt>Sources</dt><dd>${sourceCount(c)}</dd></div>
      <div><dt>Watching</dt><dd>${c.watch_count ?? 0}</dd></div>
    </dl>
    ${org ? `<p class="matrix-inspector__org">${escapeHtml(org)}</p>` : `<p class="matrix-inspector__org">No org brief yet.</p>`}
    <div class="btn-row matrix-inspector__actions">
      <button type="button" class="btn-secondary" data-inspector-watch>${c.user_watched ? "Watching" : "Watch"}</button>
      <button type="button" class="btn-primary" data-inspector-pursue>${c.claimed_by ? "Stop pursuing" : "Pursue"}</button>
      <button type="button" class="btn-secondary" data-inspector-open>Open case</button>
    </div>`;

  el.querySelector("[data-inspector-watch]")?.addEventListener("click", async () => {
    try {
      await apiFetch(`/cases/${c.id}/watch`, { method: "POST", body: "{}" });
      emitDataChanged("watch");
      await renderMatrix();
    } catch (err) {
      alert(err.message);
    }
  });
  el.querySelector("[data-inspector-pursue]")?.addEventListener("click", async () => {
    try {
      await apiFetch(`/cases/${c.id}/toggle-claim`, { method: "POST", body: "{}" });
      emitDataChanged("claim");
      await renderMatrix();
    } catch (err) {
      alert(err.message);
    }
  });
  el.querySelector("[data-inspector-open]")?.addEventListener("click", () => {
    navigate("case", { id: c.id });
  });
}

async function loadMetricsLegend(visible, total) {
  const footer = document.getElementById("matrix-legend-stats");
  if (!footer) return;
  try {
    const m = await apiFetch("/metrics/summary");
    const q = m.byQuadrant ?? {};
    const cap =
      total > visible
        ? `Showing ${visible} of ${total} by gap. `
        : "";
    footer.innerHTML = `
      <strong>Live archive:</strong>
      ${cap}${m.totals?.published ?? 0} published ·
      urgent ${q.urgent_gap ?? 0} ·
      hidden gem ${q.hidden_gem ?? 0}
    `;
  } catch {
    footer.textContent =
      total > visible
        ? `Showing ${visible} of ${total} clusters. Pick a desk to see the rest.`
        : "Matrix updates every 60s and when cases change.";
  }
}

export async function renderMatrix() {
  const plot = document.getElementById("matrix-plot");
  const zone = document.getElementById("matrix-plot-zone");
  if (!plot) return;

  plot.querySelectorAll("[data-bubble]").forEach((el) => el.remove());
  zone?.querySelectorAll(".matrix-empty")?.forEach((el) => el.remove());

  let cases = [];
  try {
    cases = await apiFetch("/cases?view=matrix");
  } catch (err) {
    console.error(err);
  }

  cases = applyAutoDesk(cases);
  if (currentFilters.domain) {
    cases = cases.filter((c) => caseMatchesDesk(c, currentFilters.domain));
  }
  renderLegend();

  const sliced = cases.filter(matchesSlice);
  const ranked = [...sliced].sort(
    (a, b) => Number(b.gap_score ?? 0) - Number(a.gap_score ?? 0)
  );
  const cap = allDesksMode() ? MAX_ALL_DESKS : 80;
  const visible = ranked.slice(0, cap);
  lastCases = visible;
  if (selectedId && !visible.some((c) => c.id === selectedId)) {
    selectedId = null;
  }

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "matrix-empty";
    empty.innerHTML = `
      <p>${cases.length ? "Nothing in this slice. Clear Urgent / Pursued / Watching." : "No published cases on this desk yet."}</p>
      <div class="btn-row">
        <button type="button" class="btn-primary" data-goto-home>Case Map</button>
        <button type="button" class="btn-secondary" data-goto-submit>Submit</button>
      </div>`;
    empty.querySelector("[data-goto-home]")?.addEventListener("click", () => navigate("home"));
    empty.querySelector("[data-goto-submit]")?.addEventListener("click", () => navigate("submit"));
    zone?.appendChild(empty);
    renderInspector();
    loadMetricsLegend(0, sliced.length);
    return;
  }

  const nextSnapshot = new Map();
  const ordered = [...visible].sort((a, b) => bubbleSize(b) - bubbleSize(a));
  for (const c of ordered) {
    const key = caseSnapshotKey(c);
    nextSnapshot.set(c.id, key);
    const updated = prevSnapshot.has(c.id) && prevSnapshot.get(c.id) !== key;
    plot.appendChild(renderBubble(c, basePosition(c, plot), updated));
  }

  prevSnapshot = nextSnapshot;
  renderInspector();
  loadMetricsLegend(visible.length, sliced.length);
}

export function mount(container) {
  didAutoDesk = false;
  selectedId = null;
  viewSlice = "all";
  currentFilters = { domain: readDesk() || null };

  container.innerHTML = `
    <div class="matrix-page">
      <header class="matrix-page-header">
        <p class="page-eyebrow">Case Matrix</p>
        <h1 class="page-title page-title--serif">Demand vs coverage</h1>
        <p class="page-lead">
          One desk at a time. Vertical is pain; horizontal is in-market coverage — expert notes do not move a bubble right.
        </p>
      </header>
      <div class="matrix-layout">
        <aside class="matrix-legend">
          <h2 class="matrix-legend__title">How to read it</h2>
          <div class="matrix-slice" role="tablist" aria-label="Matrix slice">
            <button type="button" class="matrix-slice__btn is-active" data-slice="all">All</button>
            <button type="button" class="matrix-slice__btn" data-slice="urgent">Urgent</button>
            <button type="button" class="matrix-slice__btn" data-slice="pursued">Pursued</button>
            <button type="button" class="matrix-slice__btn" data-slice="watched">Watching</button>
          </div>
          <div id="matrix-legend-items"></div>
          <div class="matrix-inspector" id="matrix-inspector"></div>
          <p class="matrix-legend__footer" id="matrix-legend-stats">
            Loading live stats…
          </p>
        </aside>
        <div class="matrix-frame">
          <div class="matrix-canvas">
            <p class="matrix-label matrix-label-y">Demand / pain →</p>
            <div class="matrix-plot-zone" id="matrix-plot-zone">
              <div class="matrix-plot-inner" id="matrix-plot">
                <div class="axis-line axis-h"></div>
                <div class="axis-line axis-v"></div>
                <span class="matrix-quad matrix-quad--tl">Urgent gap</span>
                <span class="matrix-quad matrix-quad--tr">Painful, covered</span>
                <span class="matrix-quad matrix-quad--bl">Hidden gem</span>
                <span class="matrix-quad matrix-quad--br">Saturated</span>
              </div>
            </div>
            <p class="matrix-label matrix-label-x">In-market coverage →</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const debouncedRender = debounce(() => renderMatrix(), 300);

  container.querySelectorAll("[data-slice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewSlice = btn.dataset.slice || "all";
      container.querySelectorAll("[data-slice]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      renderMatrix();
    });
  });

  document.getElementById("matrix-plot")?.addEventListener("click", () => {
    selectedId = null;
    highlightSelected();
    renderInspector();
  });

  renderLegend();
  renderInspector();
  renderMatrix();
  pollTimer = setInterval(renderMatrix, POLL_MS);

  resizeHandler = () => {
    clearTimeout(resizeHandler._t);
    resizeHandler._t = setTimeout(renderMatrix, 150);
  };
  window.addEventListener("resize", resizeHandler);

  const unsubData = onDataChanged(debouncedRender);
  const unsubDesk = onDeskChanged((desk) => {
    const next = desk || null;
    if ((currentFilters.domain || null) === next) return;
    didAutoDesk = true;
    currentFilters = { ...currentFilters, domain: next };
    selectedId = null;
    renderMatrix();
  });

  return () => {
    window.removeEventListener("resize", resizeHandler);
    clearInterval(pollTimer);
    unsubData();
    unsubDesk();
  };
}
