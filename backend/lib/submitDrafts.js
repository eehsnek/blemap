/**
 * Analyze-then-confirm drafts. Memory is the source of truth for the
 * current process; Supabase is best-effort so a missing table or
 * query-builder mistake cannot fail the user submit.
 */

function warnDraft(action, err) {
  const message = err?.message || String(err);
  console.warn(`submit_drafts ${action}:`, message);
}

export async function persistSubmitDraft(supabase, draft) {
  try {
    const { error } = await supabase.from("submit_drafts").upsert({
      id: draft.id,
      user_id: draft.user_id || null,
      raw_input: draft.raw_input,
      analysis: draft.analysis,
      expires_at: new Date(draft.expiresAt).toISOString(),
    });
    if (error) warnDraft("persist", error);
  } catch (err) {
    warnDraft("persist", err);
  }
}

export async function loadSubmitDraft(supabase, drafts, draftId) {
  const mem = drafts.get(draftId);
  if (mem) {
    if (mem.expiresAt && mem.expiresAt < Date.now()) {
      drafts.delete(draftId);
    } else {
      return mem;
    }
  }
  try {
    const { data, error } = await supabase
      .from("submit_drafts")
      .select("id, user_id, raw_input, analysis, expires_at")
      .eq("id", draftId)
      .maybeSingle();
    if (error || !data) return null;
    if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) {
      await dropRemoteDraft(supabase, draftId);
      return null;
    }
    const draft = {
      id: data.id,
      user_id: data.user_id,
      raw_input: data.raw_input,
      analysis: data.analysis,
      embedding: null,
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : 0,
    };
    drafts.set(draftId, draft);
    return draft;
  } catch (err) {
    warnDraft("load", err);
    return null;
  }
}

async function dropRemoteDraft(supabase, draftId) {
  try {
    const { error } = await supabase
      .from("submit_drafts")
      .delete()
      .eq("id", draftId);
    if (error) warnDraft("delete", error);
  } catch (err) {
    warnDraft("delete", err);
  }
}

export async function dropSubmitDraft(supabase, drafts, draftId) {
  drafts.delete(draftId);
  await dropRemoteDraft(supabase, draftId);
}
