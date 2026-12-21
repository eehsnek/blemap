import express from "express";
import { generateEmbedding } from "../services/embeddingService.js";
import { findNearestCase } from "../services/caseService.js";
import { authenticate } from "../middleware/authMiddleware.js";
import { processSubmission } from "../services/submissionService.js";
import { moderateCase } from "../services/moderationService.js";

import {
  createSubmission,
  updateSubmissionAnalysis
} from "../repositories/submissionRepository.js";

import {
  getPendingSubmissions,
  confirmSubmission,
  rejectSubmission
} from "../repositories/submissionRepository.js";
import { getCaseById } from "../services/caseService.js";

import { requireAdmin } from "../middleware/authmwAdmin.js";

const router = express.Router();

router.post(
  "/submit",
  authenticate,
  async (req, res) => {
    const { text } = req.body;

    if (typeof text !== "string" || text.trim() === "") {
      return res.status(400).json({
        error: "Input required"
      });
    }

    const authorization = req.headers.authorization;
    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

    if (!token) {
      return res.status(401).json({
        error: "Missing or invalid authorization token"
      });
    }

    try {
      // 1. Persist the original submission.
      const submission = await createSubmission(
        text.trim(),
        token,
        req.user.id
      );

      // 2. Generate its embedding.
      const embedding = await generateEmbedding(text.trim());

      // 3. Find the closest existing case.
      const nearestCase = await findNearestCase(embedding);

      // 4. Persist the analysis using the same authenticated token.
      const updatedSubmission = await updateSubmissionAnalysis(
        submission.id,
        embedding,
        nearestCase.case?.id ?? null,
        nearestCase.similarity ?? 0,
        token
      );

      // 5. Return the analyzed submission for admin review.
      return res.status(200).json({
        submission: updatedSubmission,
        matched: nearestCase.case !== null,
        similarity: nearestCase.similarity
      });

    } catch (err) {
      console.error("Submit error:", err);

      return res.status(500).json({
        error: err.message
      });
    }
  }
);


router.get(
  "/admin/submissions",
  authenticate,
  requireAdmin,
  async (req, res) => {
    try {
      const submissions = await getPendingSubmissions();

      return res.status(200).json({ submissions });
    } catch (err) {
      console.error("Admin confirmation error:", err);
      console.error("Error message:", err.message);
      console.error("Error details:", err.details);
      console.error("Error hint:", err.hint);

      if (err.status === 409) {
        return res.status(409).json({ error: err.message });
      }

      return res.status(500).json({
        error: "Unable to confirm submission"
      });
    }
  }
);

router.post(
  "/admin/submissions/:id/confirm",
  authenticate,
  requireAdmin,
  async (req, res) => {
    const submissionId = Number(req.params.id);

    if (
      !Number.isSafeInteger(submissionId) ||
      submissionId <= 0
    ) {
      return res.status(400).json({
        error: "A valid submission ID is required"
      });
    }

    try {
      const submission = await processSubmission(submissionId);

      return res.status(200).json({
        message: "Submission confirmed",
        submission
      });
    } catch (err) {
      console.error("Admin confirmation error:", err);

      return res.status(err.status || 500).json({
        error: err.message || "Unable to confirm submission"
      });
    }
  }
);

router.post(
  "/admin/submissions/:id/reject",
  authenticate,
  requireAdmin,
  async (req, res) => {
    const submissionId = Number(req.params.id);

    if (
      !Number.isSafeInteger(submissionId) ||
      submissionId <= 0
    ) {
      return res.status(400).json({
        error: "A valid submission ID is required"
      });
    }

    try {
      const submission = await rejectSubmission(submissionId);

      return res.status(200).json({
        message: "Submission rejected",
        submission
      });
    } catch (err) {
      if (err.status === 409) {
        return res.status(409).json({ error: err.message });
      }

      console.error("Admin rejection error:", err.message);

      return res.status(500).json({
        error: "Unable to reject submission"
      });
    }
  }
);

router.patch(
  "/admin/cases/:id/moderation",
  authenticate,
  requireAdmin,
  async (req, res) => {
    const caseId = req.params.id;
    const { action, reason } = req.body;
    const actorId = req.user.id;

    if (!action) {
      return res.status(400).json({ error: "Action is required" });
    }

    try {
      const updatedCase = await moderateCase({ caseId, action, reason, actorId });
      return res.status(200).json({ case: updatedCase });
    } catch (err) {
      console.error("Moderation error:", err.message);

      if (err.status) {
        return res.status(err.status).json({ error: err.message });
      }
      return res.status(500).json({ error: "Unable to moderate case" });
    }
  }
);

// Add this import at the top
import { getAllCasesAdmin } from "../repositories/caseRepository.js";

// Add this route alongside your other admin routes
router.get(
  "/admin/cases",
  authenticate,
  requireAdmin,
  async (req, res) => {
    try {
      const cases = await getAllCasesAdmin();
      return res.status(200).json({ cases });
    } catch (err) {
      console.error("Admin fetch cases error:", err);
      return res.status(500).json({ error: "Unable to fetch cases" });
    }
  }
);

export default router;