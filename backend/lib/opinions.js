import { OPINION_STANCES } from "../../shared/taxonomy.js";

const STANCE_IDS = new Set(OPINION_STANCES.map((s) => s.id));

export function normalizeOpinion(body = {}) {
  const text = String(body.solve_text || body.body || "").trim();
  const stance = String(body.stance || "context").trim();
  const affiliation_title = String(body.affiliation_title || "").trim().slice(0, 80);
  const affiliation_org = String(body.affiliation_org || "").trim().slice(0, 120);
  const profile_url = String(body.profile_url || "").trim().slice(0, 300);
  const capacity = body.capacity === "org" ? "org" : "personal";
  const years = Number(body.years_experience);
  const years_experience = Number.isFinite(years)
    ? Math.max(0, Math.min(60, Math.round(years)))
    : null;

  if (text.length < 40) {
    return {
      error: "Opinion needs at least a short paragraph (who you are and what you see).",
      status: 400,
    };
  }
  if (!STANCE_IDS.has(stance)) {
    return { error: "Pick a valid stance for this opinion.", status: 400 };
  }
  if (!affiliation_title && !affiliation_org) {
    return {
      error: "Add your role or organization so others can weigh this as expert opinion.",
      status: 400,
    };
  }
  if (capacity === "org" && !affiliation_org) {
    return {
      error: "Organization feedback needs an organization name.",
      status: 400,
    };
  }
  if (profile_url && !/^https?:\/\//i.test(profile_url)) {
    return { error: "Profile URL must start with http:// or https://", status: 400 };
  }

  return {
    solve_text: text,
    stance,
    affiliation_title: affiliation_title || null,
    affiliation_org: affiliation_org || null,
    years_experience,
    profile_url: profile_url || null,
    capacity,
  };
}

export function isOrgAlreadyServed(opinion) {
  return (
    opinion?.stance === "already_served" &&
    opinion?.capacity === "org" &&
    Boolean(opinion?.affiliation_org)
  );
}
