import { createClient } from "@supabase/supabase-js";
import { createMemoryStore } from "./memoryStore.js";
import { analyzeSubmission } from "../ai/analyzeSubmission.js";
import { analyzeSolve, solveAiEnforced } from "../ai/analyzeSolve.js";
import {
  buildActivityFeed,
  buildMetricsSummary,
  MS_WEEK,
} from "../lib/aggregateMetrics.js";
import { applyCaseFilters } from "../lib/caseFilters.js";
import { logSupabaseCaseEvent } from "../lib/caseEvents.js";
import { caseNeedsDesk, decoratePrecase } from "../lib/adminCases.js";
import {
  CONFIRMATIONS_REQUIRED,
  enrichCase,
} from "../lib/caseMetrics.js";
import {
  orgSlug,
  stampOpinionExpertise,
  verificationKey,
  XP_CONFIRMED,
  XP_REJECTED,
} from "../lib/expertise.js";
import { groupExpertiseClaims } from "../lib/expertiseQueue.js";
import { promotePrecase, rejectPrecase } from "../ingestion/precaseActions.js";
import { canonicalDomain } from "../../shared/taxonomy.js";
import { randomUUID } from "node:crypto";
import { createSupabaseIngestionAdapter } from "../ingestion/adapters/supabaseAdapter.js";
import { runScrapeJob } from "../ingestion/runScrapeJob.js";
import { promoteSignal } from "../ingestion/promoteSignal.js";
import {
  persistSubmitDraft,
  loadSubmitDraft,
  dropSubmitDraft,
} from "../lib/submitDrafts.js";
import { buildUserProfile } from "../lib/userProfile.js";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

function createSupabaseStore() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  const supabase = createClient(url, key);
  const drafts = new Map();
  const schema = {
    domainSecondary: true,
    watches: true,
    opinionCols: true,
    expertise: true,
  };

  async function loadVerifications(userIds = []) {
    if (!schema.expertise) return new Map();
    let q = supabase.from("expertise_verifications").select("*");
    if (userIds.length) q = q.in("user_id", [...new Set(userIds)]);
    const { data, error } = await q;
    if (error) {
      schema.expertise = false;
      return new Map();
    }
    const map = new Map();
    for (const row of data || []) {
      map.set(verificationKey(row.user_id, row.organization, row.desk), row);
    }
    return map;
  }

  function ingestionAdapter() {
    return createSupabaseIngestionAdapter(supabase, fetchCasesQuery);
  }

  async function fetchCasesQuery(filters = {}) {
    let q = supabase.from("cases").select("*");
    if (filters.status) q = q.eq("status", filters.status);
    if (filters.publishedOnly) q = q.eq("status", "published");
    // Desk matching (primary + secondary + aliases) is applied in JS via
    // applyCaseFilters so a missing domain_secondary column cannot 500.
    if (filters.lifecycle_state) q = q.eq("lifecycle_state", filters.lifecycle_state);
    if (filters.source) q = q.eq("source", filters.source);
    if (filters.q) {
      const term = `%${filters.q}%`;
      q = q.or(`topic.ilike.${term},summary.ilike.${term}`);
    }
    const { data, error } = await q.order("created_at", { ascending: false });
    if (error) throw error;
    return data ?? [];
  }

  async function maxPain() {
    const { data } = await supabase.from("cases").select("pain_count");
    return Math.max(...(data ?? []).map((c) => c.pain_count ?? 0), 1);
  }

  async function logEvent(params) {
    const c = await store.getCase(params.caseId);
    const metadata = {
      ...params.metadata,
      topic: c?.topic,
      gap_score: c?.gap_score,
    };
    return logSupabaseCaseEvent(supabase, { ...params, metadata }).catch((err) => {
      console.warn("case_events:", err.message);
      return null;
    });
  }

  async function enrichRow(c, userId, maxPainVal, verifications) {
    const { data: solves } = await supabase
      .from("solves")
      .select("*")
      .eq("case_id", c.id);

    let user_pained = false;
    let user_confirmed = false;
    let user_watched = false;
    let watch_count = 0;
    if (userId) {
      const { data: pv } = await supabase
        .from("case_pain_votes")
        .select("case_id")
        .eq("case_id", c.id)
        .eq("user_id", userId)
        .maybeSingle();
      user_pained = Boolean(pv);

      const { data: cv } = await supabase
        .from("case_confirmations")
        .select("case_id")
        .eq("case_id", c.id)
        .eq("user_id", userId)
        .maybeSingle();
      user_confirmed = Boolean(cv);

      if (schema.watches) {
        const { data: wv, error: wErr } = await supabase
          .from("case_watches")
          .select("case_id")
          .eq("case_id", c.id)
          .eq("user_id", userId)
          .maybeSingle();
        if (wErr && /case_watches/i.test(wErr.message)) schema.watches = false;
        else user_watched = Boolean(wv);
      }
    }
    if (schema.watches) {
      const { count, error: cErr } = await supabase
        .from("case_watches")
        .select("case_id", { count: "exact", head: true })
        .eq("case_id", c.id);
      if (cErr && /case_watches/i.test(cErr.message)) schema.watches = false;
      else watch_count = count ?? 0;
    }

    return enrichCase(
      {
        ...c,
        user_pained,
        user_confirmed,
        user_watched,
        watch_count,
        solves: solves ?? [],
      },
      { solves: solves ?? [], maxPain: maxPainVal, verifications }
    );
  }

  async function enrichAll(rows, userId) {
    const mp = await maxPain();
    const verifications = await loadVerifications();
    return Promise.all(rows.map((c) => enrichRow(c, userId, mp, verifications)));
  }

  const store = {
    mode: "supabase",

    async listCases(userId, opts = {}) {
      const rows = await fetchCasesQuery(opts.filters ?? {});
      const enriched = await enrichAll(rows, userId);
      return applyCaseFilters(enriched, opts.filters ?? {});
    },

    async listMatrixCases(userId, filters = {}) {
      const rows = await fetchCasesQuery({ publishedOnly: true, ...filters });
      const enriched = await enrichAll(rows, userId);
      return applyCaseFilters(
        enriched.filter((c) => !c.flagged),
        filters
      );
    },

    async listProspectorCases(userId, filters = {}) {
      const all = await this.listMatrixCases(userId, filters);
      return all
        .filter((c) => !c.claimed_by && c.lifecycle_state !== "green")
        .sort((a, b) => b.gap_score - a.gap_score);
    },

    async getCase(id, userId = null) {
      const { data: c, error } = await supabase
        .from("cases")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error || !c) return null;
      return enrichRow(
        c,
        userId,
        await maxPain(),
        await loadVerifications()
      );
    },

    async getUserProfile(userId, account = {}) {
      const cases = await enrichAll(await fetchCasesQuery(), userId);
      const { data: confs } = await supabase
        .from("case_confirmations")
        .select("case_id")
        .eq("user_id", userId);
      const { data: userSolves } = await supabase
        .from("solves")
        .select("case_id, accepted, user_id, stance")
        .eq("user_id", userId);
      const { data: watchRows } = await supabase
        .from("case_watches")
        .select("case_id")
        .eq("user_id", userId);
      const { data: expert } = await supabase
        .from("profiles")
        .select(
          "organization, title, years_experience, expertise_domain, public_profile_url"
        )
        .eq("id", userId)
        .maybeSingle();
      const verification = await this.getVerification(
        userId,
        expert?.organization || account.organization,
        expert?.expertise_domain || account.expertise_domain
      );
      return buildUserProfile({
        account: {
          id: userId,
          ...account,
          ...(expert || {}),
          verification,
        },
        cases,
        confirmationIds: (confs || []).map((row) => row.case_id),
        solves: userSolves || [],
        watchedIds: (watchRows || []).map((row) => row.case_id),
      });
    },

    async getRelatedCases(id, { limit = 5 } = {}) {
      const { data: c } = await supabase
        .from("cases")
        .select("id, embedding")
        .eq("id", id)
        .maybeSingle();
      if (!c?.embedding) return [];
      const { findSimilarCases } = await import("../services/caseSimilarity.js");
      const matches = await findSimilarCases(c.embedding, {
        matchCount: limit + 1,
        threshold: 0.5,
      });
      return matches.filter((m) => String(m.id) !== String(id)).slice(0, limit);
    },

    async analyzeSubmit({ text, userId }) {
      const { generateEmbedding } = await import("../services/embeddingService.js");
      const { findSimilarCases } = await import("../services/caseSimilarity.js");
      const rows = await fetchCasesQuery();
      const embedding = await generateEmbedding(text);
      const embeddingMatches = embedding
        ? await findSimilarCases(embedding, {
            candidates: rows,
            matchCount: 5,
            // suggest floor; classifyMatches applies merge threshold
            threshold: Number(process.env.EMBEDDING_SUGGEST_THRESHOLD ?? 0.5),
          })
        : [];
      const analysis = await analyzeSubmission(text, rows, {
        embeddingMatches,
        strictHeuristic: true,
      });
      const draftId = randomUUID();
      const draft = {
        id: draftId,
        raw_input: text,
        user_id: userId,
        analysis,
        embedding,
        expiresAt: Date.now() + DRAFT_TTL_MS,
      };
      drafts.set(draftId, draft);
      await persistSubmitDraft(supabase, draft);
      return {
        draftId,
        ...analysis,
        embeddingAvailable: Boolean(embedding),
      };
    },

    async confirmSubmit({ draftId, userId, mergeIntoCaseId, forceNew = false }) {
      const draft = await loadSubmitDraft(supabase, drafts, draftId);
      if (!draft) return { error: "Draft not found or expired", status: 404 };
      if (draft.user_id && userId && draft.user_id !== userId) {
        return { error: "Not authorized for this draft", status: 403 };
      }
      const { analysis } = draft;
      if (!analysis.isValid) {
        return { error: analysis.rejectionMessage, status: 400 };
      }

      const shouldMerge =
        !forceNew && Boolean(mergeIntoCaseId || analysis.isDuplicate);

      if (shouldMerge) {
        const id = mergeIntoCaseId || analysis.duplicateCaseId;
        const c = await this.getCase(id);
        if (!c) return { error: "Case not found", status: 404 };
        await supabase
          .from("cases")
          .update({ pain_count: c.pain_count + 1 })
          .eq("id", id);
        await dropSubmitDraft(supabase, drafts, draftId);
        await logEvent({
          caseId: id,
          eventType: "merged_signal",
          actorId: userId,
          source: "user",
          metadata: {
            via: "embedding",
            similarity: analysis.embeddingSimilarity ?? null,
          },
        }).catch(() => {});
        return {
          matched: true,
          case: await this.getCase(id),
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
      const insertRow = {
          topic: s.topic,
          summary: s.summary,
          pain_count: Math.max(1, Math.round((s.pain_level ?? 0.5) * 10)),
          lifecycle_state: "grey",
          status: "pending",
          confirmation_count: 0,
          domain: s.domain,
          domain_secondary: s.domain_secondary || null,
          discipline: s.discipline || null,
          category: s.category,
          mode: "ai-assisted",
          raw_input: draft.raw_input,
          source: "user",
          cta_text: s.cta_text,
          submitted_by: userId,
          ...(embedding ? { embedding } : {}),
        };
      let { data, error } = await supabase.from("cases").insert(insertRow).select().single();
      if (error && /domain_secondary|discipline/i.test(error.message)) {
        delete insertRow.domain_secondary;
        delete insertRow.discipline;
        ({ data, error } = await supabase.from("cases").insert(insertRow).select().single());
      }
      if (error) throw error;
      await dropSubmitDraft(supabase, drafts, draftId);
      await logEvent({
        caseId: data.id,
        eventType: "submitted",
        actorId: userId,
        source: "user",
      });
      return {
        matched: false,
        pending: true,
        case: await enrichRow(data, userId, await maxPain()),
        message: `Needs ${CONFIRMATIONS_REQUIRED} confirmations to publish.`,
      };
    },

    async confirmCase(caseId, userId) {
      const { error: insErr } = await supabase
        .from("case_confirmations")
        .insert({ case_id: caseId, user_id: userId });
      if (insErr?.code === "23505") {
        return { error: "Already confirmed", status: 409 };
      }
      if (insErr) throw insErr;

      const { data: c } = await supabase
        .from("cases")
        .select("confirmation_count, status")
        .eq("id", caseId)
        .single();
      const next = (c?.confirmation_count ?? 0) + 1;
      const wasPending = c?.status === "pending";
      const status =
        c?.status === "pending" && next >= CONFIRMATIONS_REQUIRED
          ? "published"
          : c?.status;
      await supabase
        .from("cases")
        .update({ confirmation_count: next, status })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "confirmed",
        actorId: userId,
        metadata: { confirmation_count: next },
      });
      if (wasPending && status === "published") {
        await logEvent({
          caseId,
          eventType: "published",
          actorId: userId,
          source: "system",
        });
      }
      return {
        confirmation_count: next,
        status,
        published: status === "published",
        case: await this.getCase(caseId, userId),
      };
    },

    async togglePain(caseId, userId) {
      const { data: existing } = await supabase
        .from("case_pain_votes")
        .select("case_id")
        .eq("case_id", caseId)
        .eq("user_id", userId)
        .maybeSingle();

      if (existing) {
        await supabase
          .from("case_pain_votes")
          .delete()
          .eq("case_id", caseId)
          .eq("user_id", userId);
        const { data: c } = await supabase
          .from("cases")
          .select("pain_count")
          .eq("id", caseId)
          .single();
        const next = Math.max(0, (c?.pain_count ?? 0) - 1);
        await supabase.from("cases").update({ pain_count: next }).eq("id", caseId);
        await logEvent({
          caseId,
          eventType: "pain_removed",
          actorId: userId,
          metadata: { pain_count: next },
        });
        return { state: "unpained", pain_count: next };
      }

      await supabase.from("case_pain_votes").insert({
        case_id: caseId,
        user_id: userId,
      });
      const { data: c } = await supabase
        .from("cases")
        .select("pain_count")
        .eq("id", caseId)
        .single();
      const next = (c?.pain_count ?? 0) + 1;
      await supabase.from("cases").update({ pain_count: next }).eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "pain_added",
        actorId: userId,
        metadata: { pain_count: next },
      });
      return { state: "pained", pain_count: next };
    },

    async toggleClaim(caseId, userId) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      if (c.status !== "published") {
        return { error: "Only published cases can be claimed", status: 400 };
      }
      if (c.claimed_by === userId) {
        const { data: unclaimed, error: unclaimErr } = await supabase
          .from("cases")
          .update({ claimed_by: null, lifecycle_state: "grey" })
          .eq("id", caseId)
          .eq("claimed_by", userId)
          .select("id")
          .maybeSingle();
        if (unclaimErr) throw unclaimErr;
        if (!unclaimed) {
          return { error: "Already claimed", status: 409 };
        }
        await logEvent({ caseId, eventType: "unclaimed", actorId: userId });
        return { state: "unclaimed" };
      }
      if (c.claimed_by) return { error: "Already claimed", status: 409 };

      // Atomic claim: only succeed if still unclaimed (SR-07).
      const { data: claimed, error: claimErr } = await supabase
        .from("cases")
        .update({ claimed_by: userId, lifecycle_state: "orange" })
        .eq("id", caseId)
        .is("claimed_by", null)
        .select("id")
        .maybeSingle();
      if (claimErr) throw claimErr;
      if (!claimed) {
        return { error: "Already claimed", status: 409 };
      }
      await logEvent({ caseId, eventType: "claimed", actorId: userId });
      return { state: "claimed" };
    },

    async toggleWatch(caseId, userId) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const { data: existing } = await supabase
        .from("case_watches")
        .select("case_id")
        .eq("case_id", caseId)
        .eq("user_id", userId)
        .maybeSingle();
      if (existing) {
        await supabase
          .from("case_watches")
          .delete()
          .eq("case_id", caseId)
          .eq("user_id", userId);
        await logEvent({ caseId, eventType: "unwatched", actorId: userId });
        return { state: "unwatched" };
      }
      const { error } = await supabase
        .from("case_watches")
        .insert({ case_id: caseId, user_id: userId });
      if (error) return { error: error.message, status: 400 };
      await logEvent({ caseId, eventType: "watched", actorId: userId });
      return { state: "watched" };
    },

    async updateExpertProfile(userId, patch = {}) {
      const row = {
        organization: patch.organization ?? null,
        title: patch.title ?? null,
        years_experience: patch.years_experience ?? null,
        expertise_domain: patch.expertise_domain ?? null,
        public_profile_url: patch.public_profile_url ?? null,
      };
      const { data, error } = await supabase
        .from("profiles")
        .update(row)
        .eq("id", userId)
        .select(
          "organization, title, years_experience, expertise_domain, public_profile_url"
        )
        .maybeSingle();
      if (error) return { error: error.message, status: 400 };
      return data || row;
    },

    async addSolve(caseId, userId, solveText, extras = {}) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const analysis = await analyzeSolve(solveText, c);
      if (solveAiEnforced() && !analysis.isRelevant) {
        return {
          error: analysis.rejectionMessage || "Opinion does not address this case",
          status: 422,
          analysis,
        };
      }
      const { data: expert } = await supabase
        .from("profiles")
        .select("organization, public_profile_url, expertise_domain")
        .eq("id", userId)
        .maybeSingle();
      const desk = canonicalDomain(c.domain) || "";
      const verification = await this.getVerification(
        userId,
        extras.affiliation_org || expert?.organization,
        desk
      );
      const expertise_status =
        extras.expertise_status ||
        stampOpinionExpertise(
          {
            affiliation_org: extras.affiliation_org,
            profile_url: extras.profile_url || expert?.public_profile_url,
          },
          {
            email: extras.email,
            organization: extras.affiliation_org || expert?.organization,
            public_profile_url:
              extras.profile_url || expert?.public_profile_url,
            verification,
          }
        );
      const insertRow = {
        case_id: caseId,
        user_id: userId,
        solve_text: solveText,
        stance: extras.stance || "context",
        affiliation_title: extras.affiliation_title || null,
        affiliation_org: extras.affiliation_org || null,
        years_experience: extras.years_experience ?? null,
        profile_url: extras.profile_url || null,
        capacity: extras.capacity === "org" ? "org" : "personal",
        expertise_status,
      };
      let { data: solve, error } = await supabase
        .from("solves")
        .insert(insertRow)
        .select()
        .single();
      if (error && /expertise_status/i.test(error.message)) {
        schema.expertise = false;
        delete insertRow.expertise_status;
        ({ data: solve, error } = await supabase
          .from("solves")
          .insert(insertRow)
          .select()
          .single());
      }
      if (error) throw error;
      await supabase
        .from("cases")
        .update({ solve_count: (c?.solve_count ?? 0) + 1 })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "solve_added",
        actorId: userId,
        metadata: { solve_id: solve.id },
      });
      return { solve, analysis };
    },

    async analyzeSolveProposal(caseId, solveText) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      return { analysis: await analyzeSolve(solveText, c) };
    },

    async acceptSolve(solveId, userId) {
      const { data: solve } = await supabase
        .from("solves")
        .select("*, cases(claimed_by, id)")
        .eq("id", solveId)
        .single();
      if (!solve) return { error: "Solution not found", status: 404 };
      if (solve.cases?.claimed_by !== userId) {
        return { error: "Only claimant can accept", status: 403 };
      }
      await supabase
        .from("solves")
        .update({ accepted: false })
        .eq("case_id", solve.case_id);
      await supabase.from("solves").update({ accepted: true }).eq("id", solveId);
      await supabase
        .from("cases")
        .update({ lifecycle_state: "green" })
        .eq("id", solve.case_id);
      await logEvent({
        caseId: solve.case_id,
        eventType: "solve_accepted",
        actorId: userId,
        metadata: { solve_id: solveId },
      });
      return { solve };
    },

    async unacceptSolve(solveId, userId) {
      const { data: solve } = await supabase
        .from("solves")
        .select("*, cases(claimed_by, id)")
        .eq("id", solveId)
        .single();
      if (!solve) return { error: "Solution not found", status: 404 };
      if (solve.cases?.claimed_by !== userId) {
        return { error: "Only claimant can unaccept", status: 403 };
      }
      await supabase.from("solves").update({ accepted: false }).eq("id", solveId);
      await supabase
        .from("cases")
        .update({ lifecycle_state: "orange" })
        .eq("id", solve.case_id);
      await logEvent({
        caseId: solve.case_id,
        eventType: "solve_unaccepted",
        actorId: userId,
        metadata: { solve_id: solveId },
      });
      return { solve };
    },

    async markSolved(caseId, userId, outcomeUrl, outcomeNote) {
      const c = await this.getCase(caseId);
      if (!c || c.claimed_by !== userId) {
        return { error: "Only claimant can mark solved", status: 403 };
      }
      await supabase
        .from("cases")
        .update({
          lifecycle_state: "green",
          outcome_url: outcomeUrl,
          outcome_note: outcomeNote,
        })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "marked_solved",
        actorId: userId,
        metadata: { outcome_url: outcomeUrl, outcome_note: outcomeNote },
      });
      return { case: await this.getCase(caseId) };
    },

    async getCaseEvents(caseId, limit = 50) {
      const { data, error } = await supabase
        .from("case_events")
        .select("*")
        .eq("case_id", caseId)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) {
        console.warn("case_events fetch:", error.message);
        return [];
      }
      return data ?? [];
    },

    async getMetricsSummary() {
      const enriched = await enrichAll(await fetchCasesQuery(), null);
      const lastRun = await ingestionAdapter().getLastScrapeRun();
      const { data: precaseRows } = await supabase.from("precase").select("ai_status");
      const precaseByStatus = {};
      for (const p of precaseRows ?? []) {
        const s = p.ai_status || "pending";
        precaseByStatus[s] = (precaseByStatus[s] ?? 0) + 1;
      }
      const weekAgo = new Date(Date.now() - MS_WEEK).toISOString();
      const { count: confCount } = await supabase
        .from("case_events")
        .select("*", { count: "exact", head: true })
        .eq("event_type", "confirmed")
        .gte("created_at", weekAgo);
      const { count: solveCount } = await supabase
        .from("case_events")
        .select("*", { count: "exact", head: true })
        .eq("event_type", "solve_added")
        .gte("created_at", weekAgo);
      return buildMetricsSummary(enriched, {
        lastScrapeRun: lastRun,
        precaseByStatus,
        confirmationsLast7d: confCount ?? 0,
        solvesLast7d: solveCount ?? 0,
      });
    },

    async getRecentActivity({ limit = 20 } = {}) {
      const { data: events } = await supabase
        .from("case_events")
        .select("*, cases(topic)")
        .order("created_at", { ascending: false })
        .limit(limit);
      const eventsWithTopic = (events ?? []).map((e) => ({
        ...e,
        topic: e.cases?.topic,
      }));
      const { data: runs } = await supabase
        .from("scrape_runs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(5);
      const { data: recentCases } = await supabase
        .from("cases")
        .select("id, topic, source, status, submitted_by, created_at")
        .order("created_at", { ascending: false })
        .limit(10);
      return {
        items: buildActivityFeed({
          caseEvents: eventsWithTopic,
          scrapeRuns: runs ?? [],
          recentCases: recentCases ?? [],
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
      if (!schema.expertise || !userId) return null;
      const { data, error } = await supabase
        .from("expertise_verifications")
        .select("*")
        .eq("user_id", userId)
        .eq("organization", String(organization || "").trim())
        .eq("desk", canonicalDomain(desk) || "")
        .maybeSingle();
      if (error) {
        schema.expertise = false;
        return null;
      }
      return data || null;
    },

    async listExpertiseQueue() {
      const { data: solveRows, error } = await supabase
        .from("solves")
        .select(
          "id, case_id, user_id, stance, capacity, affiliation_org, affiliation_title, profile_url, expertise_status, created_at"
        )
        .eq("capacity", "org");
      if (error) return { claims: [] };
      const caseIds = [...new Set((solveRows || []).map((s) => s.case_id))];
      const userIds = [...new Set((solveRows || []).map((s) => s.user_id))];
      const casesById = new Map();
      if (caseIds.length) {
        const { data: caseRows } = await supabase
          .from("cases")
          .select("id, topic, domain")
          .in("id", caseIds);
        for (const row of caseRows || []) casesById.set(row.id, row);
      }
      const profilesById = new Map();
      if (userIds.length) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, organization, title, public_profile_url, expertise_domain")
          .in("id", userIds);
        for (const row of profiles || []) profilesById.set(row.id, row);
      }
      const verifications = await loadVerifications(userIds);
      return {
        claims: groupExpertiseClaims({
          solves: solveRows || [],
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
      const org = String(organization || "").trim();
      if (!userId || !org) {
        return { error: "userId and organization required", status: 400 };
      }
      const deskId = canonicalDomain(desk) || "";
      const row = {
        user_id: userId,
        organization: org,
        desk: deskId,
        status: next,
        reason: reason || null,
        actor_id: actorId,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from("expertise_verifications")
        .upsert(row, { onConflict: "user_id,organization,desk" });
      if (error) return { error: error.message, status: 400 };
      const { data: userCases } = await supabase
        .from("cases")
        .select("id, domain");
      const matchingIds = (userCases || [])
        .filter((c) => (canonicalDomain(c.domain) || "") === deskId)
        .map((c) => c.id);
      if (matchingIds.length) {
        const { data: orgSolves } = await supabase
          .from("solves")
          .select("id, affiliation_org, case_id")
          .eq("user_id", userId)
          .eq("capacity", "org")
          .in("case_id", matchingIds);
        const ids = (orgSolves || [])
          .filter((s) => orgSlug(s.affiliation_org) === orgSlug(org))
          .map((s) => s.id);
        if (ids.length) {
          await supabase
            .from("solves")
            .update({ expertise_status: next })
            .in("id", ids);
        }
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

    async adminListModeration(userId = null) {
      const rows = await fetchCasesQuery({});
      const enriched = await enrichAll(rows, userId);
      return enriched.sort(
        (a, b) =>
          new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
    },

    async adminPublish(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      if (caseNeedsDesk(c)) {
        return { error: "Assign a desk before publishing", status: 400 };
      }
      await supabase
        .from("cases")
        .update({
          status: "published",
          confirmation_count: Math.max(
            c.confirmation_count ?? 0,
            CONFIRMATIONS_REQUIRED
          ),
        })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: "published", reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminHide(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      await supabase
        .from("cases")
        .update({ status: "archived" })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: "archived", reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminRestore(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      const nextStatus =
        (c.confirmation_count ?? 0) >= CONFIRMATIONS_REQUIRED
          ? "published"
          : "pending";
      await supabase
        .from("cases")
        .update({ status: nextStatus })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "status_changed",
        actorId,
        source: "admin",
        metadata: { to: nextStatus, reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminUnclaim(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      await supabase
        .from("cases")
        .update({ claimed_by: null, lifecycle_state: "grey" })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "unclaimed",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminPatch(caseId, actorId, body = {}, reason = null) {
      const { pickAdminEdits } = await import("../lib/adminCases.js");
      const picked = pickAdminEdits(body);
      if (picked.error) return picked;
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      let { error } = await supabase
        .from("cases")
        .update(picked.patch)
        .eq("id", caseId);
      if (error && /domain_secondary|discipline|desk_classified_at/i.test(error.message)) {
        const fallback = { ...picked.patch };
        delete fallback.domain_secondary;
        delete fallback.discipline;
        delete fallback.desk_classified_at;
        const retry = await supabase
          .from("cases")
          .update(fallback)
          .eq("id", caseId);
        error = retry.error;
      }
      if (error) throw error;
      await logEvent({
        caseId,
        eventType: "admin_edited",
        actorId,
        source: "admin",
        metadata: {
          fields: Object.keys(picked.patch),
          reason: reason || undefined,
        },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminMerge(sourceId, targetId, actorId, reason = null) {
      if (sourceId === targetId) {
        return { error: "Cannot merge a case into itself", status: 400 };
      }
      const source = await this.getCase(sourceId);
      const target = await this.getCase(targetId);
      if (!source || !target) {
        return { error: "Case not found", status: 404 };
      }

      const nextPain =
        (target.pain_count ?? 0) + Math.max(1, source.pain_count ?? 1);
      const targetUpdate = { pain_count: nextPain };
      if (source.status === "published" && target.status === "pending") {
        targetUpdate.status = "published";
        targetUpdate.confirmation_count = Math.max(
          target.confirmation_count ?? 0,
          CONFIRMATIONS_REQUIRED
        );
      }

      await supabase.from("cases").update(targetUpdate).eq("id", targetId);
      await supabase
        .from("solves")
        .update({ case_id: targetId })
        .eq("case_id", sourceId);
      await supabase
        .from("cases")
        .update({
          status: "archived",
          claimed_by: null,
          lifecycle_state:
            source.lifecycle_state === "green" ? "green" : "grey",
        })
        .eq("id", sourceId);

      const { count } = await supabase
        .from("solves")
        .select("*", { count: "exact", head: true })
        .eq("case_id", targetId);
      if (typeof count === "number") {
        await supabase
          .from("cases")
          .update({ solve_count: count })
          .eq("id", targetId);
      }

      await logEvent({
        caseId: targetId,
        eventType: "merged_case",
        actorId,
        source: "admin",
        metadata: {
          from_case_id: sourceId,
          reason: reason || undefined,
        },
      });
      await logEvent({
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
        case: await this.getCase(targetId, actorId),
        archived: await this.getCase(sourceId, actorId),
      };
    },

    async adminUnacceptSolve(solveId, actorId, reason = null) {
      const { data: solve } = await supabase
        .from("solves")
        .select("*, cases(claimed_by, id, lifecycle_state)")
        .eq("id", solveId)
        .single();
      if (!solve) return { error: "Solution not found", status: 404 };
      await supabase.from("solves").update({ accepted: false }).eq("id", solveId);
      const claimed = solve.cases?.claimed_by;
      await supabase
        .from("cases")
        .update({ lifecycle_state: claimed ? "orange" : "grey" })
        .eq("id", solve.case_id);
      await logEvent({
        caseId: solve.case_id,
        eventType: "solve_unaccepted",
        actorId,
        source: "admin",
        metadata: { solve_id: solveId, reason: reason || undefined },
      });
      return {
        solve: { ...solve, accepted: false },
        case: await this.getCase(solve.case_id, actorId),
      };
    },

    async adminFlag(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      await supabase
        .from("cases")
        .update({
          flagged: true,
          flag_reason: reason || c.flag_reason || null,
          flagged_at: new Date().toISOString(),
          flagged_by: actorId,
        })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "flagged",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async adminUnflag(caseId, actorId, reason = null) {
      const c = await this.getCase(caseId);
      if (!c) return { error: "Case not found", status: 404 };
      await supabase
        .from("cases")
        .update({
          flagged: false,
          flag_reason: null,
          flagged_at: null,
          flagged_by: null,
        })
        .eq("id", caseId);
      await logEvent({
        caseId,
        eventType: "unflagged",
        actorId,
        source: "admin",
        metadata: { reason: reason || undefined },
      });
      return { case: await this.getCase(caseId, actorId) };
    },

    async submitCase({ text }) {
      return store.confirmSubmit({
        draftId: (await store.analyzeSubmit({ text })).draftId,
        userId: null,
      });
    },
  };

  return store;
}

let store;

export function getStore() {
  if (!store) {
    store = createSupabaseStore() ?? createMemoryStore();
    console.log(`📦 Data store: ${store.mode}`);
  }
  return store;
}
