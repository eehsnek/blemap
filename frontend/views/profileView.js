import { apiFetch } from "../api.js";
import { navigate } from "../router.js";
import { escapeHtml } from "../util.js";
import { DOMAINS, domainLabel } from "/shared/taxonomy.js";

function initials(name) {
  const raw = String(name || "?").trim();
  const parts = raw.split(/[\s@.]+/).filter(Boolean);
  const letters = (parts[0]?.[0] || "?") + (parts[1]?.[0] || "");
  return letters.toUpperCase();
}

function caseList(title, rows, empty) {
  return `
    <section class="profile-ledger">
      <h2 class="profile-ledger__title">${escapeHtml(title)}</h2>
      ${
        rows.length
          ? `<ul class="profile-ledger__list">
              ${rows
                .map(
                  (c) => `
                <li>
                  <button type="button" class="profile-ledger__item" data-case="${escapeHtml(c.id)}">
                    <span class="profile-ledger__topic">${escapeHtml(c.topic)}</span>
                    <span class="profile-ledger__meta">${escapeHtml(c.desk_line || domainLabel(c.domain) || "civic")} · ${escapeHtml(c.status || "")}${
                      c.gap_score != null ? ` · Gap ${c.gap_score}` : ""
                    }</span>
                  </button>
                </li>`
                )
                .join("")}
            </ul>`
          : `<p class="profile-ledger__empty">${escapeHtml(empty)}</p>`
      }
    </section>`;
}

export async function mount(container) {
  container.innerHTML = `<p class="page-lead">Loading profile…</p>`;
  let profile;
  try {
    profile = await apiFetch("/me/profile");
  } catch (err) {
    container.innerHTML = `<p class="page-lead" style="color:#ffb779">${escapeHtml(err.message)}</p>`;
    return () => {};
  }

  const stats = profile.stats || {};
  const consensus =
    stats.consensusRate == null
      ? "—"
      : `${stats.consensusRate}%`;

  container.innerHTML = `
    <div class="profile-page">
      <header class="profile-hero">
        <span class="profile-hero__avatar" aria-hidden="true">${escapeHtml(initials(profile.displayName))}</span>
        <div>
          <p class="profile-hero__eyebrow">Expert desk</p>
          <h1 class="profile-hero__name">${escapeHtml(profile.displayName)}</h1>
          <p class="profile-hero__email">${escapeHtml(profile.email || "")}</p>
          <div class="profile-hero__roles">
            <span class="badge badge--primary">${escapeHtml(profile.roleLabel)}</span>
            ${(profile.capabilities || [])
              .filter((c) => c !== "steward")
              .map((c) => `<span class="badge badge--score">${escapeHtml(c)}</span>`)
              .join("")}
          </div>
        </div>
        <button type="button" class="btn-ghost text-sm" id="profile-settings">Notification settings</button>
      </header>

      <section class="profile-stats">
        <article class="profile-stat">
          <p class="profile-stat__value">${stats.validations ?? 0}</p>
          <p class="profile-stat__label">Validations done</p>
        </article>
        <article class="profile-stat">
          <p class="profile-stat__value">${stats.solved ?? 0}</p>
          <p class="profile-stat__label">Pursuits / outcomes</p>
        </article>
        <article class="profile-stat">
          <p class="profile-stat__value">${escapeHtml(consensus)}</p>
          <p class="profile-stat__label">Consensus rate</p>
        </article>
        <article class="profile-stat">
          <p class="profile-stat__value">${stats.submitted ?? 0}</p>
          <p class="profile-stat__label">Cases submitted</p>
        </article>
      </section>

      <section class="profile-ledger">
        <h2 class="profile-ledger__title">Expertise</h2>
        <form id="expertise-form" class="opinion-form space-y-3 max-w-xl">
          <p class="text-sm text-[#e5e2e1]/60">
            Status: <strong>${escapeHtml(profile.expertise_status || "unverified")}</strong>.
            Work email (not Gmail) must match the org, plus a public URL, before an org brief can move coverage.
            Sign-in email is what we match. Law and health need a steward confirm.
          </p>
          <label class="block text-sm">Title
            <input id="xp-title" class="mt-1 w-full bg-[#13100d] border border-[#534438]/40 rounded px-3 py-2" value="${escapeHtml(profile.title || "")}" />
          </label>
          <label class="block text-sm">Organization
            <input id="xp-org" class="mt-1 w-full bg-[#13100d] border border-[#534438]/40 rounded px-3 py-2" value="${escapeHtml(profile.organization || "")}" />
          </label>
          <label class="block text-sm">Primary desk
            <select id="xp-domain" class="mt-1 w-full bg-[#13100d] border border-[#534438]/40 rounded px-3 py-2">
              <option value="">Select</option>
              ${DOMAINS.map((d) => `<option value="${escapeHtml(d.id)}" ${profile.expertise_domain === d.id ? "selected" : ""}>${escapeHtml(d.label)}</option>`).join("")}
            </select>
          </label>
          <label class="block text-sm">Years
            <input id="xp-years" type="number" min="0" max="60" class="mt-1 w-full bg-[#13100d] border border-[#534438]/40 rounded px-3 py-2" value="${escapeHtml(profile.years_experience ?? "")}" />
          </label>
          <label class="block text-sm">Public profile URL
            <input id="xp-url" type="url" class="mt-1 w-full bg-[#13100d] border border-[#534438]/40 rounded px-3 py-2" value="${escapeHtml(profile.public_profile_url || "")}" />
          </label>
          <button type="submit" class="btn-primary">Save expertise</button>
          <p id="xp-status" class="text-sm text-[#43e2d2]" hidden></p>
        </form>
      </section>

      ${caseList("Submitted cases", profile.submitted || [], "You have not submitted a case yet.")}
      ${caseList("Validated cases", profile.validated || [], "Validate a pending case from Home to see it here.")}
      ${caseList("Watching", profile.watched || [], "Watch a cluster from Home or Prospector.")}
      ${caseList("Pursuing", [...(profile.claimed || []), ...(profile.solved || [])].filter((row, i, all) => all.findIndex((r) => r.id === row.id) === i), "Pursue a published cluster when your team is actually building.")}
    </div>
  `;

  container.querySelector("#profile-settings")?.addEventListener("click", () => {
    navigate("settings");
  });
  container.querySelectorAll("[data-case]").forEach((btn) => {
    btn.addEventListener("click", () => navigate("case", { id: btn.dataset.case }));
  });
  container.querySelector("#expertise-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = document.getElementById("xp-status");
    try {
      const saved = await apiFetch("/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          title: document.getElementById("xp-title")?.value,
          organization: document.getElementById("xp-org")?.value,
          expertise_domain: document.getElementById("xp-domain")?.value || null,
          years_experience: document.getElementById("xp-years")?.value,
          public_profile_url: document.getElementById("xp-url")?.value,
        }),
      });
      if (status) {
        status.hidden = false;
        status.textContent = `Saved · ${saved.expertise_status || "unverified"}`;
      }
    } catch (err) {
      if (status) {
        status.hidden = false;
        status.textContent = err.message;
      }
    }
  });

  return () => {};
}
