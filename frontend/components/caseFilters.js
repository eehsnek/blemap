import { escapeHtml } from "../util.js";
import { DOMAINS } from "/shared/taxonomy.js";

/**
 * Mount filter bar; calls onChange(filters) with query params object.
 * @param {HTMLElement} container
 * @param {object} opts
 * @param {function} opts.onChange
 * @param {boolean} [opts.domainOnly]
 */
export function mountCaseFilters(container, { onChange, domainOnly = false, hideDomain = false }) {
  const showDomain = !hideDomain;
  container.innerHTML = `
    <div class="case-filters">
      ${domainOnly ? "" : `<input type="search" id="cf-q" class="case-filters__input" placeholder="Search cases…" aria-label="Search cases">`}
      ${showDomain ? `<select id="cf-domain" class="case-filters__select" aria-label="Filter by domain">
        <option value="">All desks</option>
        ${DOMAINS.map((d) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.label)}</option>`).join("")}
      </select>` : ""}
      ${domainOnly ? "" : `
        <select id="cf-status" class="case-filters__select" aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="published">Published</option>
          <option value="pending">Pending</option>
        </select>
        <select id="cf-lifecycle" class="case-filters__select" aria-label="Filter by lifecycle">
          <option value="">All states</option>
          <option value="grey">Unresolved</option>
          <option value="orange">Claimed</option>
          <option value="green">Resolved</option>
        </select>
      `}
      <button type="button" id="cf-reset" class="case-filters__reset" hidden>Reset filters</button>
    </div>
  `;

  let debounceTimer;
  const readFilters = () => ({
    q: domainOnly ? null : document.getElementById("cf-q")?.value?.trim() || null,
    domain: hideDomain
      ? null
      : document.getElementById("cf-domain")?.value || null,
    status: domainOnly ? null : document.getElementById("cf-status")?.value || null,
    lifecycle_state: domainOnly
      ? null
      : document.getElementById("cf-lifecycle")?.value || null,
  });

  const isActive = (filters) =>
    Boolean(filters.q || filters.domain || filters.status || filters.lifecycle_state);

  const syncReset = () => {
    const reset = document.getElementById("cf-reset");
    if (reset) reset.hidden = !isActive(readFilters());
  };

  const emit = () => {
    const filters = readFilters();
    syncReset();
    onChange(filters);
  };

  const qEl = document.getElementById("cf-q");
  if (qEl) {
    qEl.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(emit, 300);
    });
  }

  container.querySelectorAll("select").forEach((el) => {
    el.addEventListener("change", emit);
  });

  document.getElementById("cf-reset")?.addEventListener("click", () => {
    cleanup.setFilters({
      q: "",
      domain: "",
      status: "",
      lifecycle_state: "",
    });
  });

  function cleanup() {
    clearTimeout(debounceTimer);
    container.innerHTML = "";
  }

  cleanup.setFilters = (partial = {}) => {
    const qInput = document.getElementById("cf-q");
    const domainEl = document.getElementById("cf-domain");
    const statusEl = document.getElementById("cf-status");
    const lifeEl = document.getElementById("cf-lifecycle");
    if (qInput && partial.q !== undefined) qInput.value = partial.q || "";
    if (domainEl && partial.domain !== undefined) domainEl.value = partial.domain || "";
    if (statusEl && partial.status !== undefined) statusEl.value = partial.status || "";
    if (lifeEl && partial.lifecycle_state !== undefined) {
      lifeEl.value = partial.lifecycle_state || "";
    }
    emit();
  };

  syncReset();
  return cleanup;
}

export function filtersToQuery(filters = {}) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.domain) params.set("domain", filters.domain);
  if (filters.status) params.set("status", filters.status);
  if (filters.lifecycle_state) params.set("lifecycle_state", filters.lifecycle_state);
  if (filters.view) params.set("view", filters.view);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}
