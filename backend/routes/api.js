import { Router } from "express";
import { getStore } from "../store/index.js";
import { parseCaseFilters } from "../lib/caseFilters.js";
import { optionalAuth, requireAuth, getUserId } from "../middleware/auth.js";
import { requireCronOrAdmin } from "../middleware/cronAuth.js";
import { isAdminUser, getProfileMeta } from "../middleware/requireAdmin.js";
import { stripSensitivePayload } from "../lib/caseMetrics.js";
import {
  checkResearchRate,
  searchWebProblems,
} from "../lib/researchSearch.js";
import { DOMAINS, OPINION_STANCES } from "../../shared/taxonomy.js";
import { normalizeOpinion } from "../lib/opinions.js";
import adminRouter from "./admin.js";
import devAuthRouter from "./devAuth.js";
import authSafetyRouter from "./authSafety.js";

const router = Router();
router.use(optionalAuth);

if (process.env.NODE_ENV !== "production") {
  router.use("/dev", devAuthRouter);
}

router.use("/auth", authSafetyRouter);
router.use("/admin", adminRouter);

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const id = getUserId(req);
    const isAdmin = await isAdminUser(id);
    const meta = await getProfileMeta(id);
    const username =
      meta.username || req.user?.email?.split("@")[0] || "member";
    res.json({
      id,
      email: req.user?.email ?? null,
      username,
      role: meta.role || (isAdmin ? "admin" : "user"),
      isAdmin,
      organization: meta.organization || null,
      title: meta.title || null,
      years_experience: meta.years_experience ?? null,
      expertise_domain: meta.expertise_domain || null,
      public_profile_url: meta.public_profile_url || null,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/me/profile", requireAuth, async (req, res, next) => {
  try {
    const id = getUserId(req);
    const store = getStore();
    if (!store.getUserProfile) {
      return res.status(501).json({ error: "Profile not supported" });
    }
    const isAdmin = await isAdminUser(id);
    const meta = await getProfileMeta(id);
    const profile = await store.getUserProfile(id, {
      id,
      email: req.user?.email ?? null,
      username: meta.username,
      role: meta.role || (isAdmin ? "admin" : "user"),
      isAdmin,
    });
    res.json(profile);
  } catch (err) {
    next(err);
  }
});

function sendStoreError(res, result) {
  if (result?.error) {
    return res.status(result.status ?? 400).json({ error: result.error });
  }
  return null;
}

router.get("/taxonomy", (_req, res) => {
  res.json({ domains: DOMAINS, stances: OPINION_STANCES });
});

router.patch("/me/profile", requireAuth, async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.updateExpertProfile) {
      return res.status(501).json({ error: "Profile updates not supported" });
    }
    const userId = getUserId(req);
    const result = await store.updateExpertProfile(userId, {
      organization: req.body?.organization,
      title: req.body?.title,
      years_experience: req.body?.years_experience,
      expertise_domain: req.body?.expertise_domain,
      public_profile_url: req.body?.public_profile_url,
    });
    if (result?.error) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    const { resolveExpertiseStatus } = await import("../lib/expertise.js");
    const verification = store.getVerification
      ? await store.getVerification(
          userId,
          result.organization,
          result.expertise_domain
        )
      : null;
    res.json({
      ...result,
      expertise_status: resolveExpertiseStatus({
        email: req.user?.email,
        organization: result.organization,
        public_profile_url: result.public_profile_url,
        verification,
      }),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/test", async (_req, res, next) => {
  try {
    res.json(await getStore().getPrecaseFeed());
  } catch (err) {
    next(err);
  }
});

router.post("/research/search", requireAuth, async (req, res, next) => {
  try {
    const gate = checkResearchRate(getUserId(req));
    if (!gate.ok) {
      return res.status(429).json({
        error: "Too many searches. Wait a few minutes and try again.",
        retryAfterMs: gate.retryAfterMs,
      });
    }
    const result = await searchWebProblems(req.body?.query);
    if (result.error) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/research/promote", requireAuth, async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.promoteResearchSignal) {
      return res.status(501).json({ error: "Research promote not supported" });
    }
    const permalink = String(req.body?.permalink || "").trim();
    const title = String(req.body?.title || "").trim();
    if (!permalink || !title) {
      return res.status(400).json({ error: "title and permalink are required" });
    }
    const result = await store.promoteResearchSignal(getUserId(req), {
      title,
      body: req.body?.body || "",
      permalink,
      subreddit: req.body?.subreddit,
      source: req.body?.source,
    });
    if (result?.error) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/scrape/run", requireCronOrAdmin, async (_req, res, next) => {
  try {
    const store = getStore();
    if (!store.runScrapePipeline) {
      return res.status(501).json({ error: "Scraper not available for this store" });
    }
    const result = await store.runScrapePipeline();
    if (result?.error) {
      return res.status(result.status ?? 503).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/ingestion/status", async (_req, res, next) => {
  try {
    const store = getStore();
    if (!store.getIngestionStatus) {
      return res.json({ lastRun: null });
    }
    res.json(await store.getIngestionStatus());
  } catch (err) {
    next(err);
  }
});

router.get("/metrics/summary", async (_req, res, next) => {
  try {
    const store = getStore();
    if (!store.getMetricsSummary) {
      return res.status(501).json({ error: "Metrics not available" });
    }
    res.json(await store.getMetricsSummary());
  } catch (err) {
    next(err);
  }
});

router.get("/activity/recent", async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.getRecentActivity) {
      return res.json({ items: [] });
    }
    const limit = Math.min(Number(req.query.limit) || 20, 50);
    res.json(await store.getRecentActivity({ limit }));
  } catch (err) {
    next(err);
  }
});

router.get("/cases", async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const view = req.query.view;
    const filters = parseCaseFilters(req.query);

    const redact = !(await isAdminUser(userId));
    const send = (payload) =>
      res.json(redact ? stripSensitivePayload(payload) : payload);

    if (view === "matrix") {
      return send(await getStore().listMatrixCases(userId, filters));
    }
    if (view === "prospector") {
      return send(await getStore().listProspectorCases(userId, filters));
    }
    if (view === "pending") {
      const all = await getStore().listCases(userId, { filters });
      return send(all.filter((c) => c.status === "pending"));
    }

    return send(await getStore().listCases(userId, { filters }));
  } catch (err) {
    next(err);
  }
});

router.get("/cases/:id/events", async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.getCaseEvents) {
      return res.json([]);
    }
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    res.json(await store.getCaseEvents(req.params.id, limit));
  } catch (err) {
    next(err);
  }
});

router.get("/cases/:id", async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const c = await getStore().getCase(req.params.id, userId);
    if (!c) return res.status(404).json({ error: "Case not found" });
    const redact = !(await isAdminUser(userId));
    res.json(redact ? stripSensitivePayload(c) : c);
  } catch (err) {
    next(err);
  }
});

router.get("/cases/:id/related", async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.getRelatedCases) return res.json([]);
    const limit = Math.min(Number(req.query.limit) || 5, 20);
    res.json(await store.getRelatedCases(req.params.id, { limit }));
  } catch (err) {
    next(err);
  }
});

router.post("/cases/:id/solve/analyze", async (req, res, next) => {
  try {
    const solveText = req.body?.solve_text?.trim();
    if (!solveText) {
      return res.status(400).json({ error: "solve_text is required" });
    }
    const store = getStore();
    if (!store.analyzeSolveProposal) {
      return res.status(501).json({ error: "Solve analysis not supported" });
    }
    const result = await store.analyzeSolveProposal(req.params.id, solveText);
    if (result?.error) {
      return res.status(result.status ?? 400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/submit/analyze", async (req, res, next) => {
  try {
    const text = req.body?.text?.trim();
    if (!text) return res.status(400).json({ error: "text is required" });
    const store = getStore();
    if (!store.analyzeSubmit) {
      return res.status(501).json({ error: "Analyze flow not supported" });
    }
    res.json(await store.analyzeSubmit({ text, userId: getUserId(req) }));
  } catch (err) {
    next(err);
  }
});

router.post("/submit/confirm", requireAuth, async (req, res, next) => {
  try {
    const { draftId, mergeIntoCaseId, forceNew } = req.body ?? {};
    if (!draftId) return res.status(400).json({ error: "draftId is required" });
    const result = await getStore().confirmSubmit({
      draftId,
      userId: getUserId(req),
      mergeIntoCaseId,
      forceNew: Boolean(forceNew),
    });
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/** @deprecated — prefer analyze + confirm */
router.post("/submit", async (req, res, next) => {
  try {
    const text = req.body?.text?.trim();
    if (!text) return res.status(400).json({ error: "text is required" });
    const result = await getStore().submitCase({ text });
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/cases/:id/confirm", requireAuth, async (req, res, next) => {
  try {
    const result = await getStore().confirmCase(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/cases/:id/pain", requireAuth, async (req, res, next) => {
  try {
    const result = await getStore().togglePain(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/cases/:id/toggle-claim", requireAuth, async (req, res, next) => {
  try {
    const result = await getStore().toggleClaim(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/cases/:id/watch", requireAuth, async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.toggleWatch) {
      return res.status(501).json({ error: "Watch not supported" });
    }
    const result = await store.toggleWatch(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

async function postOpinion(req, res, next) {
  try {
    const parsed = normalizeOpinion(req.body || {});
    if (parsed.error) {
      return res.status(parsed.status ?? 400).json({ error: parsed.error });
    }
    const store = getStore();
    const userId = getUserId(req);
    const { stampOpinionExpertise } = await import("../lib/expertise.js");
    const meta = await getProfileMeta(userId);
    const c = store.getCase ? await store.getCase(req.params.id, userId) : null;
    const verification = store.getVerification
      ? await store.getVerification(
          userId,
          parsed.affiliation_org || meta.organization,
          c?.domain || meta.expertise_domain
        )
      : null;
    const expertise_status = stampOpinionExpertise(parsed, {
      email: req.user?.email,
      organization: parsed.affiliation_org || meta.organization,
      public_profile_url: parsed.profile_url || meta.public_profile_url,
      verification,
    });
    const result = await store.addSolve(
      req.params.id,
      userId,
      parsed.solve_text,
      { ...parsed, expertise_status, email: req.user?.email }
    );
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
}

router.post("/cases/:id/opinion", requireAuth, postOpinion);
router.post("/cases/:id/solve", requireAuth, postOpinion);

router.post("/cases/:id/solved", requireAuth, async (req, res, next) => {
  try {
    const store = getStore();
    if (!store.markSolved) {
      return res.status(501).json({ error: "Not supported" });
    }
    const result = await store.markSolved(
      req.params.id,
      getUserId(req),
      req.body?.outcome_url,
      req.body?.outcome_note
    );
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/solves/:id/accept", requireAuth, async (req, res, next) => {
  try {
    const result = await getStore().acceptSolve(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/solves/:id/unaccept", requireAuth, async (req, res, next) => {
  try {
    const result = await getStore().unacceptSolve(req.params.id, getUserId(req));
    if (sendStoreError(res, result)) return;
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
