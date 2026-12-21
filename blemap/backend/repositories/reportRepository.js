import { supabaseAdmin } from "../../database/supabaseAdmin.js";

export async function createReport({ reporterId, targetType, targetId, reason }) {
  const { data, error } = await supabaseAdmin
    .from("content_reports")
    .insert({
      reporter_id: reporterId,
      target_type: targetType,
      target_id: targetId.toString(),
      reason: reason,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function getPendingReports() {
  const { data, error } = await supabaseAdmin
    .from("content_reports")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function resolveReport({ reportId, reviewerId, status, decision }) {
  const { data, error } = await supabaseAdmin
    .from("content_reports")
    .update({
      status,
      reviewer_id: reviewerId,
      decision,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", reportId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

// Optional: Prevent the same user from spamming the same target
export async function hasUserAlreadyReported(reporterId, targetType, targetId) {
  const { data, error } = await supabaseAdmin
    .from("content_reports")
    .select("id")
    .eq("reporter_id", reporterId)
    .eq("target_type", targetType)
    .eq("target_id", targetId.toString())
    .limit(1);

  if (error) throw error;
  return data.length > 0;
}