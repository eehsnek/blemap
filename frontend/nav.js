import { navBrandHtml } from "./brand.js";
import { navigate } from "./router.js";
import { escapeHtml } from "./util.js";
import { apiFetch } from "./api.js";
import {
  readDesk,
  writeDesk,
  onDeskChanged,
  readNavCollapsed,
  writeNavCollapsed,
} from "./lib/deskPref.js";
import { canonicalDomain, domainLabel, DOMAINS } from "/shared/taxonomy.js";

const COMMUNITY_LINKS = [
  { id: "home", label: "Clusters", mark: "C" },
  { id: "matrix", label: "Map", mark: "M" },
  { id: "prospector", label: "Research", mark: "R" },
];

const COMMUNITY_WORK = [
  { id: "profile", label: "Watching", mark: "W", countKey: "watched" },
  { id: "profile", label: "Pursuing", mark: "P", countKey: "claimed" },
];

const STEWARD_LINKS = [
  { id: "admin", label: "Queue", mark: "Q", section: "queue" },
  { id: "admin", label: "Expertise", mark: "E", section: "expertise" },
  { id: "admin", label: "Firehose", mark: "F", section: "scrape" },
  { id: "admin", label: "People", mark: "P", section: "users" },
];

function deskTitle(id) {
  return id ? domainLabel(id) : "All desks";
}

function deskMark(id) {
  return id ? domainLabel(id).slice(0, 1).toUpperCase() : "All";
}

function applyCollapsed(aside, collapsed) {
  if (!aside) return;
  aside.classList.toggle("is-collapsed", collapsed);
  document.getElementById("app-shell")?.classList.toggle("nav-collapsed", collapsed);
  const btn = aside.querySelector("[data-nav-collapse]");
  if (btn) {
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    btn.title = collapsed ? "Expand menu" : "Collapse menu";
    btn.setAttribute("aria-label", collapsed ? "Expand menu" : "Collapse menu");
  }
}

function linkButton(l, { isActive, stewardMode }) {
  const routeAttr = stewardMode
    ? `data-route="admin" data-section="${l.section || "queue"}"`
    : `data-route="${l.id}"`;
  const count = l.countKey
    ? `<span class="nav-count" data-nav-count="${escapeHtml(l.countKey)}"></span>`
    : "";
  return `
    <button type="button" ${routeAttr}
      class="nav-link${isActive ? " is-active" : ""}"
      title="${escapeHtml(l.label)}"
      aria-label="${escapeHtml(l.label)}">
      <span class="nav-link__mark" aria-hidden="true">${escapeHtml(l.mark || l.label.slice(0, 1))}</span>
      <span class="nav-link__label">${escapeHtml(l.label)}</span>
      ${count}
    </button>`;
}

/**
 * @param {string} containerId
 * @param {string} activeId
 * @param {{ isAdmin?: boolean, section?: string }} [opts]
 */
export function mountNav(containerId, activeId, opts = {}) {
  const el = document.getElementById(containerId);
  if (!el) return;

  el._navCleanup?.();

  const stewardMode = Boolean(opts.isAdmin);
  const section = opts.section || "queue";
  const collapsed = readNavCollapsed();
  const currentDesk = canonicalDomain(readDesk()) || "";

  const links = stewardMode ? STEWARD_LINKS : COMMUNITY_LINKS;

  el.innerHTML = `
    <div class="nav-head">
      ${navBrandHtml()}
      <button type="button" class="nav-collapse-btn" data-nav-collapse aria-expanded="true">‹</button>
    </div>
    ${
      stewardMode
        ? `<p class="nav-steward-label">Archive Steward</p>`
        : `
      <div class="nav-desk" data-nav-desk>
        <p class="nav-group-label">Desk</p>
        <button type="button" class="nav-desk__btn" data-desk-toggle aria-haspopup="listbox" aria-expanded="false" title="${escapeHtml(deskTitle(currentDesk))}">
          <span class="nav-link__mark" aria-hidden="true">${escapeHtml(deskMark(currentDesk))}</span>
          <span class="nav-desk__name">${escapeHtml(deskTitle(currentDesk))}</span>
          <span class="nav-desk__chevron" aria-hidden="true">▾</span>
        </button>
        <div class="nav-desk__menu hidden" role="listbox">
          <button type="button" class="nav-desk__option${!currentDesk ? " is-active" : ""}" data-desk="" role="option">All desks</button>
          ${DOMAINS.map(
            (d) => `
            <button type="button" class="nav-desk__option${currentDesk === d.id ? " is-active" : ""}" data-desk="${escapeHtml(d.id)}" role="option">
              ${escapeHtml(d.label)}
            </button>`
          ).join("")}
        </div>
      </div>`
    }
    <nav id="sidebar-nav">
      ${
        !stewardMode
          ? `<p class="nav-group-label">Look</p>`
          : ""
      }
      ${links
        .map((l) => {
          const isActive = stewardMode
            ? activeId === "admin" && (l.section || "queue") === section
            : l.id === activeId;
          return linkButton(l, { isActive, stewardMode });
        })
        .join("")}
      ${
        stewardMode
          ? ""
          : `
        <p class="nav-group-label">Work</p>
        ${COMMUNITY_WORK.map((l) =>
          linkButton(l, {
            isActive: false,
            stewardMode: false,
          })
        ).join("")}
        <p class="nav-group-label">Intake</p>
        ${linkButton(
          { id: "submit", label: "Add problem", mark: "+" },
          { isActive: activeId === "submit", stewardMode: false }
        )}`
      }
    </nav>
    <div class="nav-foot">
      ${
        stewardMode
          ? ""
          : `<button type="button" data-route="profile" class="nav-link${
              activeId === "profile" ? " is-active" : ""
            }" title="Profile" aria-label="Profile">
            <span class="nav-link__mark" aria-hidden="true">Me</span>
            <span class="nav-link__label">Profile</span>
          </button>`
      }
    </div>
  `;

  applyCollapsed(el, collapsed);
  const collapseBtn = el.querySelector("[data-nav-collapse]");
  if (collapseBtn) collapseBtn.textContent = collapsed ? "›" : "‹";

  collapseBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !el.classList.contains("is-collapsed");
    writeNavCollapsed(next);
    applyCollapsed(el, next);
    collapseBtn.textContent = next ? "›" : "‹";
    el.querySelector("[data-desk-toggle]")?.setAttribute("aria-expanded", "false");
    el.querySelector(".nav-desk__menu")?.classList.add("hidden");
  });

  const deskWrap = el.querySelector("[data-nav-desk]");
  const deskToggle = el.querySelector("[data-desk-toggle]");
  const deskMenu = el.querySelector(".nav-desk__menu");
  deskToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = deskMenu?.classList.toggle("hidden") === false;
    deskToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  deskMenu?.querySelectorAll("[data-desk]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.desk || "";
      writeDesk(id);
      deskMenu.classList.add("hidden");
      deskToggle?.setAttribute("aria-expanded", "false");
    });
  });

  const unsubDesk = onDeskChanged((desk) => {
    const id = canonicalDomain(desk) || "";
    const name = el.querySelector(".nav-desk__name");
    const mark = el.querySelector("[data-desk-toggle] .nav-link__mark");
    if (name) name.textContent = deskTitle(id);
    if (mark) mark.textContent = deskMark(id);
    deskToggle?.setAttribute("title", deskTitle(id));
    el.querySelectorAll(".nav-desk__option").forEach((opt) => {
      opt.classList.toggle("is-active", (opt.dataset.desk || "") === id);
    });
  });

  const onDocClick = (e) => {
    if (!deskWrap || deskWrap.contains(e.target)) return;
    deskMenu?.classList.add("hidden");
    deskToggle?.setAttribute("aria-expanded", "false");
  };
  document.addEventListener("click", onDocClick);

  el.querySelectorAll("[data-route]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.section) {
        navigate("admin", { section: btn.dataset.section });
      } else {
        navigate(btn.dataset.route);
      }
    });
  });

  el.querySelector("#nav-home-logo")?.addEventListener("click", () => {
    navigate(stewardMode ? "admin" : "home");
  });

  if (!stewardMode) {
    apiFetch("/me/profile")
      .then((p) => {
        const watched = p.stats?.watched ?? 0;
        const claimed = p.stats?.claimed ?? 0;
        const wEl = el.querySelector("[data-nav-count=watched]");
        const pEl = el.querySelector("[data-nav-count=claimed]");
        if (wEl) wEl.textContent = watched ? String(watched) : "";
        if (pEl) pEl.textContent = claimed ? String(claimed) : "";
      })
      .catch(() => {});
  }

  el._navCleanup = () => {
    unsubDesk();
    document.removeEventListener("click", onDocClick);
  };
}
