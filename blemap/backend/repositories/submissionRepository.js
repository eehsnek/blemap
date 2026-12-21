import { supabase, createUserClient } from "../../database/supabase.js";
import { supabaseAdmin } from "../../database/supabaseAdmin.js";

export async function createSubmission(
  description,
  accessToken,
  userId
) {
  const client = accessToken
    ? createUserClient(accessToken)
    : supabase;

  const { data, error } = await client
    .from("submissions")
    .insert({
      user_id: userId,
      raw_text: description,
      processing_status: "pending"
    })
    .select()
    .single();

  if (error) throw error;

  return data;
}

export async function getSubmissionById(id) {
  const { data, error } = await supabaseAdmin
    .from("submissions")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;

  return data;
}

export async function updateSubmissionAnalysis(
  id,
  embedding,
  matchedCaseId,
  similarityScore,
  accessToken
) {
  const client = accessToken
    ? createUserClient(accessToken)
    : supabase;

  const { data, error } = await client
    .from("submissions")
    .update({
      embedding,
      matched_case_id: matchedCaseId,
      similarity_score: similarityScore,
      processing_status: "embedded",
      review_status: "pending"
    })
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;

  return data;
}

// Admin: retrieve submissions awaiting review.
export async function getPendingSubmissions() {
  const { data, error } = await supabaseAdmin
    .from("submissions")
    .select("*")
    .eq("processing_status", "embedded")
    .eq("review_status", "pending")
    .order("created_at", { ascending: true });

  if (error) throw error;

  return data;
}

export async function confirmSubmission(id, caseId) {
  const { data, error } = await supabaseAdmin
    .from("submissions")
    .update({
      matched_case_id: caseId,
      review_status: "confirmed"
    })
    .eq("id", id)
    .eq("review_status", "pending")
    .eq("processing_status", "embedded")
    .select()
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    const err = new Error(
      "Submission not found, not ready for review, or already reviewed."
    );
    err.status = 409;
    throw err;
  }

  return data;
}

// Admin: reject a submission without deleting its record.
export async function rejectSubmission(id) {
  // First, retrieve the submission.
  const { data: submission, error: fetchError } = await supabaseAdmin
    .from("submissions")
    .select("id, processing_status, review_status")
    .eq("id", id)
    .maybeSingle();

  if (fetchError) throw fetchError;

  if (!submission) {
    const err = new Error("Submission not found.");
    err.status = 404;
    throw err;
  }

  // Check whether embedding is complete.
  if (submission.processing_status !== "embedded") {
    const err = new Error(
      "This submission needs embedding first."
    );
    err.status = 400;
    throw err;
  }

  // Check whether the submission is still pending.
  if (submission.review_status !== "pending") {
    const err = new Error(
      "This submission has already been reviewed."
    );
    err.status = 409;
    throw err;
  }

  // Reject the submission.
  const { data, error } = await supabaseAdmin
    .from("submissions")
    .update({
      review_status: "rejected"
    })
    .eq("id", id)
    .eq("review_status", "pending")
    .eq("processing_status", "embedded")
    .select()
    .maybeSingle();

  if (error) throw error;

  if (!data) {
    const err = new Error(
      "Submission could not be rejected. Its status may have changed."
    );
    err.status = 409;
    throw err;
  }

  return data;
}
