/** Controlled desks (domain) and sub-shelves (discipline). */

export const DOMAINS = [
  {
    id: "law",
    label: "Law",
    disciplines: [
      { id: "tenancy", label: "Tenant & housing law" },
      { id: "contract", label: "Contracts" },
      { id: "employment-law", label: "Employment law" },
      { id: "regulatory", label: "Regulation & compliance" },
      { id: "ip", label: "IP & privacy" },
    ],
  },
  {
    id: "health",
    label: "Health",
    aliases: ["medicine"],
    disciplines: [
      { id: "clinical-safety", label: "Clinical safety" },
      { id: "access", label: "Access to care" },
      { id: "insurance", label: "Coverage & insurance" },
    ],
  },
  {
    id: "housing",
    label: "Housing & property",
    disciplines: [
      { id: "tenancy", label: "Tenancy & deposits" },
      { id: "construction", label: "Construction" },
      { id: "land-use", label: "Land use" },
    ],
  },
  {
    id: "finance",
    label: "Finance",
    disciplines: [
      { id: "payments", label: "Payments" },
      { id: "lending", label: "Lending & credit" },
      { id: "consumer-fees", label: "Consumer fees" },
    ],
  },
  {
    id: "work",
    label: "Work & employment",
    disciplines: [
      { id: "hiring", label: "Hiring & jobs" },
      { id: "workplace", label: "Workplace" },
      { id: "payroll", label: "Pay & benefits" },
    ],
  },
  {
    id: "tech",
    label: "Technology",
    disciplines: [
      { id: "infra", label: "Infrastructure" },
      { id: "privacy", label: "Privacy & security" },
      { id: "product", label: "Product & tooling" },
    ],
  },
  {
    id: "civic",
    label: "Civic & community",
    aliases: ["general", "community"],
    disciplines: [
      { id: "local", label: "Local issues" },
      { id: "infrastructure", label: "Public infrastructure" },
    ],
  },
];

const ALIAS_TO_ID = new Map();
for (const d of DOMAINS) {
  ALIAS_TO_ID.set(d.id, d.id);
  for (const alias of d.aliases || []) ALIAS_TO_ID.set(alias, d.id);
}

export const OPINION_STANCES = [
  { id: "underserved", label: "Underserved — a real gap" },
  { id: "already_served", label: "Already served in-market" },
  { id: "not_a_problem", label: "Not a real problem" },
  { id: "needs_regulation", label: "Needs regulation / policy" },
  { id: "context", label: "Context / field note" },
];

export function domainFilterValues(deskId) {
  const rec = domainRecord(deskId);
  if (!rec) return deskId ? [String(deskId).toLowerCase()] : [];
  return [rec.id, ...(rec.aliases || [])];
}

export function canonicalDomain(raw) {
  const key = String(raw || "")
    .trim()
    .toLowerCase();
  return ALIAS_TO_ID.get(key) || null;
}

export function domainRecord(raw) {
  const id = canonicalDomain(raw);
  return DOMAINS.find((d) => d.id === id) || null;
}

export function domainLabel(raw) {
  return domainRecord(raw)?.label || (raw ? String(raw) : "Unsorted");
}

export function disciplineLabel(domainRaw, disciplineId) {
  const rec = domainRecord(domainRaw);
  const hit = rec?.disciplines?.find((d) => d.id === disciplineId);
  return hit?.label || disciplineId || null;
}

export function deskLine(caseRow) {
  const domain = domainLabel(caseRow?.domain);
  const disc = disciplineLabel(caseRow?.domain, caseRow?.discipline);
  const second = caseRow?.domain_secondary
    ? domainLabel(caseRow.domain_secondary)
    : null;
  return [domain, disc, second && second !== domain ? second : null]
    .filter(Boolean)
    .join(" · ");
}

export function caseMatchesDesk(caseRow, deskId) {
  if (!deskId) return true;
  const want = canonicalDomain(deskId);
  if (!want) return false;
  return (
    canonicalDomain(caseRow?.domain) === want ||
    canonicalDomain(caseRow?.domain_secondary) === want
  );
}

export function groupCasesByDomain(cases) {
  const buckets = new Map(DOMAINS.map((d) => [d.id, []]));
  const unsorted = [];
  for (const c of cases || []) {
    const id = canonicalDomain(c.domain);
    if (id && buckets.has(id)) buckets.get(id).push(c);
    else unsorted.push(c);
  }
  const groups = DOMAINS.map((d) => ({
    id: d.id,
    label: d.label,
    cases: buckets.get(d.id) || [],
  })).filter((g) => g.cases.length);
  if (unsorted.length) {
    groups.push({ id: "unsorted", label: "Unsorted", cases: unsorted });
  }
  return groups;
}

const RULES = [
  {
    domain: "housing",
    secondary: "law",
    discipline: "tenancy",
    re: /\b(landlord|tenant|rent(?:al)?|deposit|lease|evict)/i,
  },
  {
    domain: "law",
    discipline: "regulatory",
    re: /\b(court|lawyer|legal|sue|lawsuit|statute|liability|contract dispute)/i,
  },
  {
    domain: "health",
    discipline: "clinical-safety",
    re: /\b(doctor|hospital|diagnosis|medicine|symptom|prescription|patient|clinic)/i,
  },
  {
    domain: "finance",
    discipline: "consumer-fees",
    re: /\b(bank|fee|loan|credit|charge|fintech|payment)/i,
  },
  {
    domain: "work",
    discipline: "hiring",
    re: /\b(unemploy\w*|jobless|hiring|layoff|workforce|job seek|apprentice|entry-level)/i,
  },
  {
    domain: "tech",
    discipline: "product",
    re: /\b(app|software|api|code|server|saas|developer)/i,
  },
];

/**
 * Classify unstructured problem text into a desk + discipline.
 */
export function classifyProblem(text) {
  const raw = String(text || "");
  for (const rule of RULES) {
    if (rule.re.test(raw)) {
      return {
        domain: rule.domain,
        domain_secondary: rule.secondary || null,
        discipline: rule.discipline,
        category: rule.domain,
      };
    }
  }
  return {
    domain: "civic",
    domain_secondary: null,
    discipline: "local",
    category: "civic",
  };
}

export function sensitiveDomain(raw) {
  const id = canonicalDomain(raw);
  return id === "law" || id === "health";
}
