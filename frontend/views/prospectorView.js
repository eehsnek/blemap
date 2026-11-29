import { apiFetch } from "../api.js";
import { navigate } from "../router.js";
import { escapeHtml } from "../util.js";
import { emitDataChanged, onDataChanged, debounce } from "../lib/events.js";
import { mountCaseFilters, filtersToQuery } from "../components/caseFilters.js";
import { checkHighGapNotification } from "../lib/notifications.js";
import { readDesk, onDeskChanged } from "../lib/deskPref.js";

const POLL_MS = 60_000;
let currentFilters = { domain: readDesk() || null };

export function mount(container) {
  container.innerHTML = `
    <div class="max-w-3xl">
      <p class="text-sm uppercase tracking-wide text-[#43e2d2] mb-1">Prospector</p>
      <h1 class="text-3xl font-bold mb-2">Find underserved problems</h1>
      <p class="text-[#e5e2e1]/70 mb-6">
        Search Hacker News and Reddit for a <strong class="text-[#ffb779]">specific problem</strong>,
        then watch or pursue unclaimed clusters from the desk in the rail.
        Batch internet ingest stays on the Archive Steward desk.
      </p>

      <form id="research-form" class="research-form mb-8">
        <label class="research-form__label" for="research-query">Search the web for a problem</label>
        <div class="research-form__row">
          <input id="research-query" class="research-form__input" type="search" maxlength="200"
            placeholder="e.g. unreturned security deposit Manila" autocomplete="off" />
          <button type="submit" class="btn-primary" id="research-submit">Search</button>
        </div>
        <p id="research-status" class="research-form__status" hidden></p>
      </form>
      <div id="research-results" class="research-results mb-10 hidden"></div>

      <p id="prospector-stats" class="text-[#e5e2e1]/70 mb-4 text-sm">Loading stats…</p>
      <div id="prospector-filters" class="mb-4"></div>
      <div id="prospector-list" class="space-y-4"></div>
    </div>
  `;

  document.getElementById("research-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void runResearch();
  });

  const filterCleanup = mountCaseFilters(
    document.getElementById("prospector-filters"),
    {
      hideDomain: true,
      onChange: (filters) => {
        currentFilters = { ...filters, domain: readDesk() || null };
        loadProspectorFeed();
      },
    }
  );

  const refreshAll = debounce(() => {
    loadProspectorFeed();
    loadProspectorStats();
  }, 300);

  loadProspectorFeed();
  loadProspectorStats();

  const pollTimer = setInterval(refreshAll, POLL_MS);
  const unsubData = onDataChanged(refreshAll);
  const unsubDesk = onDeskChanged((desk) => {
    const next = desk || null;
    if ((currentFilters.domain || null) === next) return;
    currentFilters = { ...currentFilters, domain: next };
    loadProspectorFeed();
  });

  return () => {
    clearInterval(pollTimer);
    unsubData();
    unsubDesk();
    filterCleanup?.();
  };
}

function setResearchStatus(text, isError = false) {
  const el = document.getElementById("research-status");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
  el.classList.toggle("is-error", Boolean(isError));
}

async function runResearch() {
  const input = document.getElementById("research-query");
  const btn = document.getElementById("research-submit");
  const query = input?.value?.trim() || "";
  if (query.length < 3) {
    setResearchStatus("Enter at least 3 characters.", true);
    return;
  }
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Searching…";
  }
  setResearchStatus("Searching Hacker News and Reddit…");
  try {
    const data = await apiFetch("/research/search", {
      method: "POST",
      body: JSON.stringify({ query }),
    });
    renderResearchResults(data);
    const n = data.results?.length ?? 0;
    const missed = [];
    if (data.sources && !data.sources.hackernews) missed.push("Hacker News");
    if (data.sources && !data.sources.reddit) missed.push("Reddit");
    setResearchStatus(
      n
        ? `${n} result${n === 1 ? "" : "s"}${missed.length ? ` · ${missed.join(" and ")} unavailable` : ""}`
        : "No matching threads. Try a shorter or more specific query."
    );
  } catch (err) {
    setResearchStatus(err.message, true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Search";
    }
  }
}

function renderResearchResults(data) {
  const el = document.getElementById("research-results");
  if (!el) return;
  const rows = data.results || [];
  if (!rows.length) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }
  el.classList.remove("hidden");
  el.innerHTML = `
    <h2 class="text-lg font-semibold text-[#ffb779] mb-3">Web results</h2>
    <ul class="space-y-3">
      ${rows
        .map(
          (r, i) => `
        <li class="research-card">
          <p class="text-xs uppercase tracking-wide text-[#43e2d2]/80">${escapeHtml(r.source)}${
            r.subreddit ? ` · ${escapeHtml(r.subreddit)}` : ""
          }</p>
          <h3 class="font-semibold text-[#e5e2e1] mt-1">${escapeHtml(r.title)}</h3>
          ${r.body ? `<p class="text-sm text-[#e5e2e1]/60 mt-1">${escapeHtml(r.body.slice(0, 220))}</p>` : ""}
          <div class="flex flex-wrap gap-2 mt-3">
            <button type="button" class="btn-primary text-sm" data-promote="${i}">Add as pending case</button>
            <a class="btn-ghost text-sm" href="${escapeHtml(r.permalink)}" target="_blank" rel="noopener">Open source</a>
          </div>
        </li>`
        )
        .join("")}
    </ul>`;
  el.querySelectorAll("[data-promote]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = rows[Number(btn.dataset.promote)];
      if (item) void promoteResult(item, btn);
    });
  });
}

async function promoteResult(item, btn) {
  btn.disabled = true;
  const prev = btn.textContent;
  btn.textContent = "Adding…";
  try {
    const r = await apiFetch("/research/promote", {
      method: "POST",
      body: JSON.stringify({
        title: item.title,
        body: item.body,
        permalink: item.permalink,
        source: item.source,
        subreddit: item.subreddit,
      }),
    });
    emitDataChanged("research");
    if (r.status === "promoted" && r.caseId) {
      btn.textContent = "Added — view";
      btn.onclick = () => navigate("case", { id: r.caseId });
      btn.disabled = false;
      return;
    }
    if (r.status === "merged" && r.caseId) {
      btn.textContent = "Merged — view";
      btn.onclick = () => navigate("case", { id: r.caseId });
      btn.disabled = false;
      return;
    }
    if (r.status === "rejected") {
      btn.textContent = prev;
      btn.disabled = false;
      setResearchStatus(r.reason || "That thread was not a clear problem to promote.", true);
      return;
    }
    btn.textContent = r.status === "skipped" ? "Already in archive" : prev;
    btn.disabled = r.status === "skipped";
  } catch (err) {
    btn.textContent = prev;
    btn.disabled = false;
    setResearchStatus(err.message, true);
  }
}

async function loadProspectorStats() {
  const el = document.getElementById("prospector-stats");
  if (!el) return;
  try {
    const m = await apiFetch("/metrics/summary");
    el.textContent = `${m.prospector?.unclaimed ?? 0} unclaimed · avg gap ${m.prospector?.avgGap ?? 0} · ${m.prospector?.highGap ?? 0} high-gap (≥70)`;
  } catch {
    el.textContent = "Unclaimed published cases";
  }
}

async function loadProspectorFeed() {
  const list = document.getElementById("prospector-list");
  if (!list) return;

  try {
    const qs = filtersToQuery({ ...currentFilters, view: "prospector" });
    const cases = await apiFetch(`/cases${qs}`);
    checkHighGapNotification(cases);

    if (!cases.length) {
      list.innerHTML = `<p class="text-[#e5e2e1]/60">No unclaimed published cases yet. Search above, or wait until Home validations publish a case to the Matrix.</p>`;
      return;
    }

    list.innerHTML = cases
      .map(
        (c) => `
      <article class="prospector-card bg-[#201a16] rounded-lg p-4 border border-[#534438]/30 hover:border-[#ffb779]/40 transition" data-id="${escapeHtml(c.id)}">
        <div class="flex justify-between gap-2 mb-2">
          <h2 class="font-bold text-[#ffb779]">${escapeHtml(c.topic)}</h2>
          <span class="text-[#43e2d2] font-mono text-sm">Gap ${c.gap_score}</span>
        </div>
        <p class="text-[#e5e2e1]/75 text-sm">${escapeHtml(c.summary)}</p>
        <p class="text-xs text-[#43e2d2]/70 mt-2">${escapeHtml(c.desk_line || c.domain_label || c.domain || "")}</p>
        <p class="text-xs text-[#e5e2e1]/45 mt-1">Source · ${escapeHtml(c.source || "user")}</p>
        <div class="flex flex-wrap gap-2 mt-3">
          <button type="button" class="btn-secondary text-sm" data-watch="${escapeHtml(c.id)}">${c.user_watched ? "Watching" : "Watch"}</button>
          <button type="button" class="btn-primary text-sm" data-claim="${escapeHtml(c.id)}">Pursue</button>
          <button type="button" class="btn-ghost text-sm" data-open="${escapeHtml(c.id)}">Open</button>
        </div>
      </article>`
      )
      .join("");

    list.querySelectorAll("[data-open]").forEach((btn) => {
      btn.addEventListener("click", () => navigate("case", { id: btn.dataset.open }));
    });
    list.querySelectorAll("[data-watch]").forEach((btn) => {
      btn.addEventListener("click", () => void watchCase(btn.dataset.watch, btn));
    });
    list.querySelectorAll("[data-claim]").forEach((btn) => {
      btn.addEventListener("click", () => void claimCase(btn.dataset.claim, btn));
    });
  } catch (err) {
    list.innerHTML = `<p class="text-[#ffb779]">${escapeHtml(err.message)}</p>`;
  }
}

async function watchCase(id, btn) {
  btn.disabled = true;
  try {
    await apiFetch(`/cases/${id}/watch`, { method: "POST", body: "{}" });
    emitDataChanged("watch");
    loadProspectorFeed();
  } catch (err) {
    btn.disabled = false;
    alert(err.message);
  }
}

async function claimCase(id, btn) {
  btn.disabled = true;
  try {
    await apiFetch(`/cases/${id}/toggle-claim`, { method: "POST", body: "{}" });
    emitDataChanged("claim");
    navigate("case", { id });
  } catch (err) {
    btn.disabled = false;
    alert(err.message);
  }
}
