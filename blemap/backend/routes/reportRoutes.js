import express from "express";
import { submitReport, fetchPendingReports, resolveReport } from "../services/reportService.js";
import { authenticate } from "../middleware/authMiddleware.js";
import { requireAdmin } from "../middleware/authmwAdmin.js";

const router = express.Router();

// 1. User submits a report
router.post("/reports", authenticate, async (req, res) => {
  const { target_type, target_id, reason } = req.body;
  const reporterId = req.user.id;

  if (!target_type || !target_id || !reason) {
    return res.status(400).json({ error: "target_type, target_id, and reason are required." });
  }

  try {
    const report = await submitReport({
      reporterId,
      targetType: target_type,
      targetId: target_id,
      reason: reason
    });
    return res.status(201).json({ report });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// 2. Admin fetches all pending reports
router.get("/admin/reports", authenticate, requireAdmin, async (req, res) => {
  try {
    const reports = await fetchPendingReports();
    return res.status(200).json({ reports });
  } catch (err) {
    return res.status(500).json({ error: "Unable to fetch reports." });
  }
});

// 3. Admin resolves a report
router.patch("/admin/reports/:id/resolve", authenticate, requireAdmin, async (req, res) => {
  const reportId = req.params.id;
  const reviewerId = req.user.id;
  const { status, decision } = req.body; // e.g., status: "resolved", decision: "removed"

  if (!status || !decision) {
    return res.status(400).json({ error: "status and decision are required." });
  }

  try {
    const report = await resolveReport({ reportId, reviewerId, status, decision });
    return res.status(200).json({ report });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
});

export default router;