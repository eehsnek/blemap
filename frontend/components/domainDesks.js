import { DOMAINS, canonicalDomain, domainLabel } from "/shared/taxonomy.js";
import { escapeHtml } from "../util.js";
import { readDesk, writeDesk } from "../lib/deskPref.js";

/**
 * Domain desks as primary navigation, not a hidden filter.
 */
export function mountDomainDesks(container, { onChange, counts = {}, persist = true } = {}) {
  if (!container) return () => {};

  let active = persist ? canonicalDomain(readDesk()) || "" : "";

  const render = () => {
    container.innerHTML = `
      <div class="domain-desks" role="tablist" aria-label="Problem desks">
        <button type="button" class="domain-desk${!active ? " is-active" : ""}" data-desk="" role="tab" aria-selected="${!active}">
          All desks
        </button>
        ${DOMAINS.map((d) => {
          const n = Number(counts[d.id] || 0);
          return `
          <button type="button" class="domain-desk${active === d.id ? " is-active" : ""}" data-desk="${escapeHtml(d.id)}" role="tab" aria-selected="${active === d.id}">
            ${escapeHtml(d.label)}${n ? `<span class="domain-desk__count">${n}</span>` : ""}
          </button>`;
        }).join("")}
      </div>`;
    container.querySelectorAll("[data-desk]").forEach((btn) => {
      btn.addEventListener("click", () => {
        active = btn.dataset.desk || "";
        if (persist) writeDesk(active);
        render();
        onChange?.(active || null);
      });
    });
  };

  render();
  return {
    getActive: () => active || null,
    setActive: (id) => {
      active = canonicalDomain(id) || "";
      if (persist) writeDesk(active);
      render();
    },
    setCounts: (next) => {
      counts = next || {};
      render();
    },
  };
}

export function deskCountsFromCases(cases = []) {
  const counts = {};
  for (const c of cases) {
    const id = canonicalDomain(c.domain);
    if (!id) continue;
    counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

export { domainLabel };
