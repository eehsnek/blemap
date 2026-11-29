import { randomUUID } from "node:crypto";
import { analyzeSubmission } from "../ai/analyzeSubmission.js";
import { analyzeSolve, solveAiEnforced } from "../ai/analyzeSolve.js";
import {
  buildActivityFeed,
  buildMetricsSummary,
  MS_WEEK,
} from "../lib/aggregateMetrics.js";
import { applyCaseFilters } from "../lib/caseFilters.js";
import { logMemoryCaseEvent } from "../lib/caseEvents.js";
import { caseNeedsDesk, decoratePrecase } from "../lib/adminCases.js";
import { CONFIRMATIONS_REQUIRED, enrichCase } from "../lib/caseMetrics.js";
import {
  orgSlug,
  stampOpinionExpertise,
  verificationKey,
  XP_CONFIRMED,
  XP_REJECTED,
} from "../lib/expertise.js";
import { groupExpertiseClaims } from "../lib/expertiseQueue.js";
import { buildUserProfile } from "../lib/userProfile.js";
import { createMemoryIngestionAdapter } from "../ingestion/adapters/memoryAdapter.js";
import { promotePrecase, rejectPrecase } from "../ingestion/precaseActions.js";
import { runScrapeJob } from "../ingestion/runScrapeJob.js";
import { promoteSignal } from "../ingestion/promoteSignal.js";
import { canonicalDomain } from "../../shared/taxonomy.js";

function seedCases() {
  const base = [
    {
      topic: "Housing dispute",
      summary:
        "Landlord withholding deposit after move-out without itemized damages.",
      pain_count: 12,
      solve_count: 5,
      lifecycle_state: "orange",
      domain: "housing",
      domain_secondary: "law",
      discipline: "tenancy",
      category: "housing",
      subreddits: ["r/legaladvice"],
    },
    {
      topic: "Workplace complaint",
      summary:
        "Manager schedules meetings outside contracted hours with no compensation.",
      pain_count: 8,
      solve_count: 3,
      lifecycle_state: "grey",
      domain: "work",
      discipline: "workplace",
      category: "work",
      subreddits: ["r/mildlyinfuriating"],
    },
    {
      topic: "Consumer fees issue",
      summary:
        "Bank adds recurring service fees not disclosed at account opening.",
      pain_count: 2,
      solve_count: 10,
      lifecycle_state: "green",
      domain: "finance",
      category: "finance",
      subreddits: ["r/personalfinance"],
    },
    {
      topic: "Neighbor conflict",
      summary:
        "Shared wall noise after quiet hours with no building enforcement.",
      pain_count: 1,
      solve_count: 0,
      lifecycle_state: "grey",
      domain: "civic",
      discipline: "local",
      category: "civic",
      subreddits: [],
    },
  ];

  return base.map((c, i) => ({
    id: `c1111111-1111-4111-8111-11111111110${i + 1}`,
    ...c,
    claimed_by: null,
    mode: "community",
    permalinks: [],
    status: "published",
    confirmation_count: CONFIRMATIONS_REQUIRED,
    source: "seed",
    flagged: false,
    flag_reason: null,
    flagged_at: null,
    flagged_by: null,
    raw_input: c.summary,
    cta_text: "Watch this cluster or add an expert opinion.",
    created_at: new Date().toISOString(),
  }));
}

export function createMemoryStore() {
  const cases = seedCases();
  const painVotes = new Map();
  const confirmations = new Map();
  const solves = [];
  const watches = new Set();
  const expertProfiles = new Map();
  const verifications = new Map();
  const drafts = new Map();
  const precase = [];
  const scrapeRuns = [];
  const caseEvents = [];
  const seenPermalinks = new Set();
  const eventCtx = { caseEvents };

  function ingestionAdapter() {
    return createMemoryIngestionAdapter({
      cases,
      precase,
      seenPermalinks,
      scrapeRuns,
      caseEvents,
      eventCtx,
    });
  }

  function logEvent(params) {
    const c = findCase(params.caseId);
    const enriched = c
      ? enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        })
      : null;
    const metadata = {
      ...params.metadata,
      topic: c?.topic,
      gap_score: enriched?.gap_score,
    };
    return logMemoryCaseEvent(eventCtx, { ...params, metadata });
  }

  function findCase(id) {
    return cases.find((c) => c.id === id) ?? null;
  }

  function publishedCases() {
    return cases.filter((c) => c.status === "published" && !c.flagged);
  }

  function maxPain() {
    return Math.max(...cases.map((c) => c.pain_count), 1);
  }

  function listEnriched(userId, { publishedOnly = false, prospector = false, filters = {} } = {}) {
    let rows = publishedOnly ? publishedCases() : [...cases];
    if (prospector) {
      rows = rows.filter(
        (c) =>
          c.status === "published" &&
          !c.claimed_by &&
          c.lifecycle_state !== "green"
      );
    }

    const enriched = rows.map((c) => {
      const caseSolves = solves.filter((s) => s.case_id === c.id);
      return enrichCase(
        {
          ...c,
          user_pained: userId ? painVotes.has(`${c.id}:${userId}`) : false,
          user_confirmed: userId
            ? confirmations.has(`${c.id}:${userId}`)
            : false,
          user_watched: userId ? watches.has(`${c.id}:${userId}`) : false,
          watch_count: [...watches].filter((k) => k.startsWith(`${c.id}:`)).length,
        },
        { solves: caseSolves, maxPain: maxPain(), verifications }
      );
    });

    let result = enriched;
    if (prospector) {
      result = enriched.sort((a, b) => b.gap_score - a.gap_score);
    }
    return applyCaseFilters(result, filters);
  }

  return {
    mode: "memory",

    async listCases(userId, opts = {}) {
      return listEnriched(userId, opts);
    },

    async listMatrixCases(userId, filters = {}) {
      return listEnriched(userId, { publishedOnly: true, filters });
    },

    async listProspectorCases(userId, filters = {}) {
      return listEnriched(userId, { prospector: true, filters });
    },

    async getCase(id, userId = null) {
      const c = findCase(id);
      if (!c) return null;
      const caseSolves = solves.filter((s) => s.case_id === id);
      return enrichCase(
        {
          ...c,
          user_confirmed: userId
            ? confirmations.has(`${id}:${userId}`)
            : false,
          user_pained: userId ? painVotes.has(`${id}:${userId}`) : false,
          user_watched: userId ? watches.has(`${id}:${userId}`) : false,
          watch_count: [...watches].filter((k) => k.startsWith(`${id}:`)).length,
        },
        { solves: caseSolves, maxPain: maxPain(), verifications }
      );
    },

    async getUserProfile(userId, account = {}) {
      const cases = await listEnriched(userId, {});
      const confirmationIds = [...confirmations.keys()]
        .filter((key) => key.endsWith(`:${userId}`))
        .map((key) => key.slice(0, key.length - userId.length - 1));
      const expert = expertProfiles.get(userId) || {};
      return buildUserProfile({
        account: {
          id: userId,
          ...account,
          ...expert,
          verification: verifications.get(
            verificationKey(
              userId,
              expert.organization || account.organization,
              expert.expertise_domain || account.expertise_domain
            )
          ),
        },
        cases,
        confirmationIds,
        solves: solves.filter((s) => s.user_id === userId),
        watchedIds: [...watches]
          .filter((k) => k.endsWith(`:${userId}`))
          .map((k) => k.slice(0, k.length - userId.length - 1)),
      });
    },

    async getRelatedCases(id, { limit = 5 } = {}) {
      const c = findCase(id);
      if (!c?.embedding) return [];
      const { findSimilarCases } = await import("../services/caseSimilarity.js");
      const matches = await findSimilarCases(c.embedding, {
        candidates: cases,
        matchCount: limit + 1,
        threshold: 0.5,
      });
      return matches.filter((m) => String(m.id) !== String(id)).slice(0, limit);
    },

    async analyzeSubmit({ text, userId }) {
      const { generateEmbedding } = await import("../services/embeddingService.js");
      const { findSimilarCases } = await import("../services/caseSimilarity.js");
      const embedding = await generateEmbedding(text);
      const embeddingMatches = embedding
        ? await findSimilarCases(embedding, {
            candidates: cases,
            matchCount: 5,
            threshold: Number(process.env.EMBEDDING_SUGGEST_THRESHOLD ?? 0.5),
          })
        : [];
      const analysis = await analyzeSubmission(text, cases, {
        embeddingMatches,
        strictHeuristic: true,
      });
      const draftId = randomUUID();
      drafts.set(draftId, {
        id: draftId,
        raw_input: text,
        user_id: userId,
        analysis,
        embedding,
        created_at: Date.now(),
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
      return { draftId, ...analysis, embeddingAvailable: Boolean(embedding) };
    },

    async confirmSubmit({ draftId, userId, mergeIntoCaseId, forceNew = false }) {
      const draft = drafts.get(draftId);
      if (!draft) return { error: "Draft not found or expired", status: 404 };
      if (draft.expiresAt && draft.expiresAt < Date.now()) {
        drafts.delete(draftId);
        return { error: "Draft not found or expired", status: 404 };
      }
      if (draft.user_id && userId && draft.user_id !== userId) {
        return { error: "Not authorized for this draft", status: 403 };
      }

      const { analysis } = draft;
      if (!analysis.isValid) {
        return { error: analysis.rejectionMessage || "Invalid submission", status: 400 };
      }

      const shouldMerge =
        !forceNew && Boolean(mergeIntoCaseId || analysis.isDuplicate);

      if (shouldMerge) {
        const targetId = mergeIntoCaseId || analysis.duplicateCaseId;
        const existing = findCase(targetId);
        if (!existing) return { error: "Duplicate case not found", status: 404 };
        existing.pain_count += 1;
        drafts.delete(draftId);
        return {
          matched: true,
          case: enrichCase(existing, { maxPain: maxPain() }),
          message:
            "Matched an existing case — your report was added as +1 pain. Opening that case.",
        };
      }

      const s = analysis.structured;
      let embedding = draft.embedding;
      if (!embedding) {
        const { generateEmbedding, textForCaseEmbedding } = await import(
          "../services/embeddingService.js"
        );
        embedding = await generateEmbedding(
          textForCaseEmbedding({
            topic: s.topic,
            summary: s.summary,
            raw_input: draft.raw_input,
          })
        );
      }
      const created = {
        id: randomUUID(),
        topic: s.topic,
        summary: s.summary,
        pain_count: Math.max(1, Math.round((s.pain_level ?? 0.5) * 10)),
        solve_count: 0,
        lifecycle_state: "grey",
        claimed_by: null,
        mode: "ai-assisted",
        subreddits: [],
        permalinks: [],
        status: "pending",
        confirmation_count: 0,
        domain: s.domain || "civic",
        domain_secondary: s.domain_secondary || null,
        discipline: s.discipline || null,
        category: s.category || s.domain || "civic",
        raw_input: draft.raw_input,
        source: "user",
        cta_text: s.cta_text,
        submitted_by: userId,
        embedding: embedding || null,
        created_at: new Date().toISOString(),
      };
      cases.push(created);
      drafts.delete(draftId);
      logEvent({
        caseId: created.id,
        eventType: "submitted",
        actorId: userId,
        source: "user",
        metadata: { domain: created.domain },
      });
      return {
        matched: false,
        pending: true,
        case: enrichCase(created, { maxPain: maxPain() }),
        message: `Case submitted. Needs ${CONFIRMATIONS_REQUIRED} community confirmations to appear on the matrix.`,
      };
    },

    async confirmCase(caseId, userId) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const key = `${caseId}:${userId}`;
      if (confirmations.has(key)) {
        return { error: "You already confirmed this case", status: 409 };
      }
      confirmations.set(key, true);
      c.confirmation_count = (c.confirmation_count ?? 0) + 1;
      const wasPending = c.status === "pending";
      if (
        c.status === "pending" &&
        c.confirmation_count >= CONFIRMATIONS_REQUIRED
      ) {
        c.status = "published";
      }
      logEvent({
        caseId: caseId,
        eventType: "confirmed",
        actorId: userId,
        metadata: { confirmation_count: c.confirmation_count },
      });
      if (wasPending && c.status === "published") {
        logEvent({
          caseId: caseId,
          eventType: "published",
          actorId: userId,
          source: "system",
        });
      }
      return {
        confirmation_count: c.confirmation_count,
        status: c.status,
        published: c.status === "published",
        case: await this.getCase(caseId, userId),
      };
    },

    async togglePain(caseId, userId) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const key = `${caseId}:${userId}`;
      if (painVotes.has(key)) {
        painVotes.delete(key);
        c.pain_count = Math.max(0, c.pain_count - 1);
        logEvent({
          caseId: caseId,
          eventType: "pain_removed",
          actorId: userId,
          metadata: { pain_count: c.pain_count },
        });
        return { state: "unpained", pain_count: c.pain_count };
      }
      painVotes.set(key, true);
      c.pain_count += 1;
      logEvent({
        caseId: caseId,
        eventType: "pain_added",
        actorId: userId,
        metadata: { pain_count: c.pain_count },
      });
      return { state: "pained", pain_count: c.pain_count };
    },

    async toggleClaim(caseId, userId) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      if (c.status !== "published") {
        return { error: "Only published cases can be claimed", status: 400 };
      }
      if (c.claimed_by === userId) {
        c.claimed_by = null;
        c.lifecycle_state = "grey";
        logEvent({
          caseId: caseId,
          eventType: "unclaimed",
          actorId: userId,
        });
        return { state: "unclaimed", case: enrichCase(c, { maxPain: maxPain() }) };
      }
      if (c.claimed_by) {
        return { error: "Case already claimed by another user", status: 409 };
      }
      c.claimed_by = userId;
      c.lifecycle_state = "orange";
      logEvent({
        caseId: caseId,
        eventType: "claimed",
        actorId: userId,
      });
      return { state: "claimed", case: enrichCase(c, { maxPain: maxPain() }) };
    },

    async toggleWatch(caseId, userId) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const key = `${caseId}:${userId}`;
      if (watches.has(key)) {
        watches.delete(key);
        logEvent({ caseId, eventType: "unwatched", actorId: userId });
        return { state: "unwatched", watch_count: [...watches].filter((k) => k.startsWith(`${caseId}:`)).length };
      }
      watches.add(key);
      logEvent({ caseId, eventType: "watched", actorId: userId });
      return { state: "watched", watch_count: [...watches].filter((k) => k.startsWith(`${caseId}:`)).length };
    },

    async updateExpertProfile(userId, patch = {}) {
      const prev = expertProfiles.get(userId) || {};
      const next = {
        ...prev,
        organization: patch.organization ?? prev.organization ?? null,
        title: patch.title ?? prev.title ?? null,
        years_experience:
          patch.years_experience ?? prev.years_experience ?? null,
        expertise_domain: patch.expertise_domain ?? prev.expertise_domain ?? null,
        public_profile_url:
          patch.public_profile_url ?? prev.public_profile_url ?? null,
      };
      expertProfiles.set(userId, next);
      return next;
    },

    async addSolve(caseId, userId, solveText, extras = {}) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const enriched = enrichCase(c, {
        solves: solves.filter((s) => s.case_id === caseId),
        maxPain: maxPain(),
        verifications,
      });
      const analysis = await analyzeSolve(solveText, enriched);
      if (solveAiEnforced() && !analysis.isRelevant) {
        return {
          error: analysis.rejectionMessage || "Opinion does not address this case",
          status: 422,
          analysis,
        };
      }
      const profile = expertProfiles.get(userId) || {};
      const desk = canonicalDomain(c.domain) || "";
      const expertise_status =
        extras.expertise_status ||
        stampOpinionExpertise(
          {
            affiliation_org: extras.affiliation_org,
            profile_url: extras.profile_url || profile.public_profile_url,
          },
          {
            email: extras.email,
            organization: extras.affiliation_org || profile.organization,
            public_profile_url:
              extras.profile_url || profile.public_profile_url,
            verification: verifications.get(
              verificationKey(
                userId,
                extras.affiliation_org || profile.organization,
                desk
              )
            ),
          }
        );
      const solve = {
        id: randomUUID(),
        case_id: caseId,
        user_id: userId,
        solve_text: solveText,
        accepted: false,
        stance: extras.stance || "context",
        affiliation_title: extras.affiliation_title || null,
        affiliation_org: extras.affiliation_org || null,
        years_experience: extras.years_experience ?? null,
        profile_url: extras.profile_url || null,
        capacity: extras.capacity === "org" ? "org" : "personal",
        expertise_status,
        created_at: new Date().toISOString(),
      };
      solves.push(solve);
      c.solve_count += 1;
      logEvent({
        caseId: caseId,
        eventType: "opinion_added",
        actorId: userId,
        metadata: { solve_id: solve.id, stance: solve.stance },
      });
      return {
        solve,
        analysis,
        case: enrichCase(c, { solves, maxPain: maxPain(), verifications }),
      };
    },

    async analyzeSolveProposal(caseId, solveText) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const enriched = enrichCase(c, {
        solves: solves.filter((s) => s.case_id === caseId),
        maxPain: maxPain(),
      });
      return { analysis: await analyzeSolve(solveText, enriched) };
    },

    async acceptSolve(solveId, userId) {
      const solve = solves.find((s) => s.id === solveId);
      if (!solve) return { error: "Solution not found", status: 404 };
      const c = findCase(solve.case_id);
      if (!c || c.claimed_by !== userId) {
        return { error: "Only the claimant can accept solutions", status: 403 };
      }
      solves.forEach((s) => {
        if (s.case_id === c.id) s.accepted = s.id === solveId;
      });
      c.lifecycle_state = "green";
      logEvent({
        caseId: c.id,
        eventType: "solve_accepted",
        actorId: userId,
        metadata: { solve_id: solveId },
      });
      return { solve, case: enrichCase(c, { solves, maxPain: maxPain() }) };
    },

    async unacceptSolve(solveId, userId) {
      const solve = solves.find((s) => s.id === solveId);
      if (!solve) return { error: "Solution not found", status: 404 };
      const c = findCase(solve.case_id);
      if (!c || c.claimed_by !== userId) {
        return { error: "Only the claimant can unaccept solutions", status: 403 };
      }
      solve.accepted = false;
      c.lifecycle_state = c.claimed_by ? "orange" : "grey";
      logEvent({
        caseId: c.id,
        eventType: "solve_unaccepted",
        actorId: userId,
        metadata: { solve_id: solveId },
      });
      return { solve, case: enrichCase(c, { solves, maxPain: maxPain() }) };
    },

    async markSolved(caseId, userId, outcomeUrl, outcomeNote) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      if (c.claimed_by !== userId) {
        return { error: "Only claimant can mark solved", status: 403 };
      }
      c.lifecycle_state = "green";
      c.outcome_url = outcomeUrl || null;
      c.outcome_note = outcomeNote || null;
      logEvent({
        caseId: caseId,
        eventType: "marked_solved",
        actorId: userId,
        metadata: { outcome_url: outcomeUrl, outcome_note: outcomeNote },
      });
      return { case: enrichCase(c, { maxPain: maxPain() }) };
    },

    async getCaseEvents(caseId, limit = 50) {
      return caseEvents
        .filter((e) => e.case_id === caseId)
        .slice(-limit)
        .reverse();
    },

    async getMetricsSummary() {
      const enriched = listEnriched(null);
      const adapter = ingestionAdapter();
      const lastRun = await adapter.getLastScrapeRun();
      const precaseRows = precase;
      const precaseByStatus = {};
      for (const p of precaseRows) {
        const s = p.ai_status || "pending";
        precaseByStatus[s] = (precaseByStatus[s] ?? 0) + 1;
      }
      const weekAgo = Date.now() - MS_WEEK;
      const confirmationsLast7d = caseEvents.filter(
        (e) =>
          e.event_type === "confirmed" &&
          new Date(e.created_at).getTime() > weekAgo
      ).length;
      const solvesLast7d = caseEvents.filter(
        (e) =>
          e.event_type === "solve_added" &&
          new Date(e.created_at).getTime() > weekAgo
      ).length;
      return buildMetricsSummary(enriched, {
        lastScrapeRun: lastRun,
        precaseByStatus,
        confirmationsLast7d,
        solvesLast7d,
      });
    },

    async getRecentActivity({ limit = 20 } = {}) {
      const enriched = listEnriched(null);
      const recentCases = [...cases]
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
        .slice(0, 10);
      const eventsWithTopic = [...caseEvents]
        .slice(-limit)
        .reverse()
        .map((e) => {
          const c = findCase(e.case_id);
          return { ...e, topic: c?.topic };
        });
      return {
        items: buildActivityFeed({
          caseEvents: eventsWithTopic,
          scrapeRuns: [...scrapeRuns].slice(-5).reverse(),
          recentCases,
          limit,
        }),
      };
    },

    async getPrecaseFeed() {
      const inserted = decoratePrecase(
        await ingestionAdapter().listPrecaseFeed(40)
      );
      return { inserted };
    },

    async adminRejectPrecase(permalink, _actorId, reason) {
      return rejectPrecase(ingestionAdapter(), permalink, reason);
    },

    async adminPromotePrecase(permalink, actorId, patch = {}) {
      return promotePrecase(ingestionAdapter(), permalink, {
        domain: patch.domain,
        discipline: patch.discipline,
        actorId,
      });
    },

    async getVerification(userId, organization, desk) {
      return (
        verifications.get(verificationKey(userId, organization, desk)) || null
      );
    },

    async listExpertiseQueue() {
      const casesById = new Map(cases.map((c) => [c.id, c]));
      const profilesById = expertProfiles;
      return {
        claims: groupExpertiseClaims({
          solves,
          casesById,
          profilesById,
          emailsById: new Map(),
          verifications,
        }),
      };
    },

    async setExpertiseVerification(
      actorId,
      { userId, organization, desk, status, reason } = {}
    ) {
      const next = String(status || "").toLowerCase();
      if (next !== XP_CONFIRMED && next !== XP_REJECTED) {
        return { error: "status must be confirmed or rejected", status: 400 };
      }
      if (!userId || !String(organization || "").trim()) {
        return { error: "userId and organization required", status: 400 };
      }
      const deskId = canonicalDomain(desk) || "";
      const key = verificationKey(userId, organization, deskId);
      const row = {
        user_id: userId,
        organization: String(organization).trim(),
        desk: deskId,
        status: next,
        reason: reason || null,
        actor_id: actorId,
        updated_at: new Date().toISOString(),
      };
      verifications.set(key, row);
      for (const s of solves) {
        if (String(s.user_id) !== String(userId)) continue;
        if (orgSlug(s.affiliation_org) !== orgSlug(organization)) continue;
        const c = findCase(s.case_id);
        if ((canonicalDomain(c?.domain) || "") !== deskId) continue;
        s.expertise_status = next;
      }
      return { verification: row };
    },

    async getIngestionStatus() {
      const lastRun = await ingestionAdapter().getLastScrapeRun();
      return { lastRun };
    },

    async runScrapePipeline() {
      return runScrapeJob(ingestionAdapter());
    },

    async promoteResearchSignal(userId, signal = {}) {
      return promoteSignal(
        {
          title: signal.title,
          body: signal.body || "",
          permalink: signal.permalink,
          subreddit: signal.subreddit,
          source:
            signal.source === "reddit"
              ? "reddit"
              : signal.source === "hackernews"
                ? "hackernews"
                : "ingest",
        },
        ingestionAdapter(),
        { actorId: userId }
      );
    },

    async adminListModeration() {
      return [...cases]
        .map((c) =>
          enrichCase(c, {
            solves: solves.filter((s) => s.case_id === c.id),
            maxPain: maxPain(),
            verifications,
          })
        )
        .sort(
          (a, b) =>
            new Date(b.created_at || 0).getTime() -
            new Date(a.created_at || 0).getTime()
        );
    },

    async adminPublish(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      if (caseNeedsDesk(c)) {
        return { error: "Assign a desk before publishing", status: 400 };
      }
      c.status = "published";
      c.confirmation_count = Math.max(
        c.confirmation_count ?? 0,
        CONFIRMATIONS_REQUIRED
      );
      logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: "published", reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminHide(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      c.status = "archived";
      logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: "archived", reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminRestore(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      c.status =
        (c.confirmation_count ?? 0) >= CONFIRMATIONS_REQUIRED
          ? "published"
          : "pending";
      logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: c.status, reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminUnclaim(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      c.claimed_by = null;
      if (c.lifecycle_state === "orange" || c.lifecycle_state === "green") {
        c.lifecycle_state = "grey";
      }
      logEvent({
        caseId,
        eventType: "unclaimed",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminPatch(caseId, actorId, body = {}, reason = null) {
      const { pickAdminEdits } = await import("../lib/adminCases.js");
      const picked = pickAdminEdits(body);
      if (picked.error) return picked;
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      Object.assign(c, picked.patch);
      logEvent({
        caseId,
        eventType: "admin_edited",
        actorId,
        source: "admin",
        metadata: {
          fields: Object.keys(picked.patch),
          reason: reason || undefined,
        },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminMerge(sourceId, targetId, actorId, reason = null) {
      if (sourceId === targetId) {
        return { error: "Cannot merge a case into itself", status: 400 };
      }
      const source = findCase(sourceId);
      const target = findCase(targetId);
      if (!source || !target) {
        return { error: "Case not found", status: 404 };
      }
      target.pain_count =
        (target.pain_count ?? 0) + Math.max(1, source.pain_count ?? 1);
      for (const s of solves) {
        if (s.case_id === sourceId) s.case_id = targetId;
      }
      target.solve_count = solves.filter((s) => s.case_id === targetId).length;
      if (source.status === "published" && target.status === "pending") {
        target.status = "published";
        target.confirmation_count = Math.max(
          target.confirmation_count ?? 0,
          CONFIRMATIONS_REQUIRED
        );
      }
      source.status = "archived";
      source.claimed_by = null;
      if (source.lifecycle_state !== "green") source.lifecycle_state = "grey";
      logEvent({
        caseId: targetId,
        eventType: "merged_case",
        actorId,
        source: "admin",
        metadata: {
          from_case_id: sourceId,
          reason: reason || undefined,
        },
      });
      logEvent({
        caseId: sourceId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: {
          to: "archived",
          merged_into: targetId,
          reason: reason || undefined,
        },
      });
      return {
        case: enrichCase(target, {
          solves: solves.filter((s) => s.case_id === targetId),
          maxPain: maxPain(),
        }),
        archived: enrichCase(source, { maxPain: maxPain() }),
      };
    },

    async adminUnacceptSolve(solveId, actorId, reason = null) {
      const solve = solves.find((s) => s.id === solveId);
      if (!solve) return { error: "Solution not found", status: 404 };
      const c = findCase(solve.case_id);
      if (!c) return { error: "Case not found", status: 404 };
      solve.accepted = false;
      if (c.lifecycle_state === "green") {
        c.lifecycle_state = c.claimed_by ? "orange" : "grey";
      }
      logEvent({
        caseId: c.id,
        eventType: "solve_unaccepted",
        actorId,
        source: "admin",
        metadata: { solve_id: solveId, reason: reason || undefined },
      });
      return {
        solve,
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminFlag(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      c.flagged = true;
      c.flag_reason = reason || c.flag_reason || null;
      c.flagged_at = new Date().toISOString();
      c.flagged_by = actorId;
      logEvent({
        caseId,
        eventType: "flagged",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    async adminUnflag(caseId, actorId, reason = null) {
      const c = findCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      c.flagged = false;
      c.flag_reason = null;
      c.flagged_at = null;
      c.flagged_by = null;
      logEvent({
        caseId,
        eventType: "unflagged",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return {
        case: enrichCase(c, {
          solves: solves.filter((s) => s.case_id === c.id),
          maxPain: maxPain(),
        }),
      };
    },

    /** @deprecated direct submit — use analyze + confirm */
    async submitCase({ text }) {
      const analysis = await analyzeSubmission(text, cases);
      if (!analysis.isValid) {
        return { error: analysis.rejectionMessage, status: 400 };
      }
      if (analysis.isDuplicate && analysis.duplicateCase) {
        analysis.duplicateCase.pain_count += 1;
        return { matched: true, case: analysis.duplicateCase };
      }
      const s = analysis.structured;
      const created = {
        id: randomUUID(),
        topic: s.topic,
        summary: s.summary,
        pain_count: 1,
        solve_count: 0,
        lifecycle_state: "grey",
        claimed_by: null,
        mode: "ai-assisted",
        subreddits: [],
        permalinks: [],
        status: "pending",
        confirmation_count: 0,
        domain: s.domain,
        category: s.category,
        raw_input: text,
        source: "user",
        cta_text: s.cta_text,
        created_at: new Date().toISOString(),
      };
      cases.push(created);
      return { matched: false, case: enrichCase(created, { maxPain: maxPain() }) };
    },
  };
}
