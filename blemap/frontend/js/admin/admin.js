import { supabase } from "../supabase.js";

// Keep this consistent with adminLogin.js.
const API_BASE_URL = "http://localhost:4000";

const submissionList = document.getElementById("submission-list");
const messageBox = document.getElementById("admin-message");

let accessToken = null;

function showMessage(message, type = "info") {
  messageBox.textContent = message;
  messageBox.style.color =
    type === "error" ? "red" :
    type === "success" ? "green" : "inherit";
}

async function apiRequest(path, method = "GET", body = null) {
  const options = {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  };

  if (body) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, options);
  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(result.error || `Request failed (${response.status}).`);
  }

  return result;
}

async function loadSubmissions() {
  submissionList.textContent = "Loading submissions...";
  showMessage("");

  try {
    const result = await apiRequest("/api/admin/submissions");

    // Supports either a direct array or { submissions: [...] }.
    const submissions = Array.isArray(result)
      ? result
      : result.submissions;

    if (!Array.isArray(submissions)) {
      throw new Error("Unexpected response from the submissions endpoint.");
    }

    renderSubmissions(submissions);

  } catch (error) {
    console.error("Loading submissions failed:", error);
    submissionList.textContent = "Unable to load submissions.";
    showMessage(error.message, "error");
  }
}

function renderSubmissions(submissions) {
  submissionList.replaceChildren();

  if (submissions.length === 0) {
    const emptyMessage = document.createElement("p");
    emptyMessage.textContent = "No pending submissions.";
    submissionList.appendChild(emptyMessage);
    return;
  }

  submissions.forEach((submission) => {
    const card = document.createElement("article");
    card.className = "admin-submission-card";

    const heading = document.createElement("h3");
    heading.textContent = `Submission #${submission.id}`;

    const date = document.createElement("p");
    date.textContent = submission.created_at
      ? new Date(submission.created_at).toLocaleString()
      : "Date unavailable";

    const content = document.createElement("p");
    content.textContent = submission.raw_text || "No submission text.";

    const actions = document.createElement("div");
    actions.className = "admin-submission-actions";

    const confirmButton = document.createElement("button");
    confirmButton.textContent = "Confirm";
    confirmButton.addEventListener("click", () => {
      reviewSubmission(submission.id, "confirm", confirmButton, rejectButton);
    });

    const rejectButton = document.createElement("button");
    rejectButton.textContent = "Reject";
    rejectButton.addEventListener("click", () => {
      reviewSubmission(submission.id, "reject", confirmButton, rejectButton);
    });

    actions.append(confirmButton, rejectButton);
    card.append(heading, date, content, actions);
    submissionList.appendChild(card);
  });
}

async function reviewSubmission(id, action, confirmButton, rejectButton) {
  const confirmed = window.confirm(
    `Are you sure you want to ${action} submission #${id}?`
  );

  if (!confirmed) return;

  confirmButton.disabled = true;
  rejectButton.disabled = true;

  try {
    await apiRequest(
      `/api/admin/submissions/${id}/${action}`,
      "POST"
    );

    showMessage(
      `Submission #${id} ${action === "confirm" ? "confirmed" : "rejected"}.`,
      "success"
    );

    await loadSubmissions();

  } catch (error) {
    console.error(`Could not ${action} submission:`, error);
    showMessage(error.message, "error");

    confirmButton.disabled = false;
    rejectButton.disabled = false;
  }
}

const caseList = document.getElementById("case-list");

async function loadCases() {
  caseList.textContent = "Loading cases...";
  try {
    const result = await apiRequest("/api/admin/cases");
    renderCases(result.cases);
  } catch (error) {
    console.error("Loading cases failed:", error);
    caseList.textContent = "Unable to load cases.";
    showMessage(error.message, "error");
  }
}

function renderCases(cases) {
  caseList.replaceChildren();
  if (cases.length === 0) {
    caseList.textContent = "No cases found.";
    return;
  }

  const table = document.createElement("table");
  table.className = "admin-table";
  table.style.width = "100%";
  table.style.borderCollapse = "collapse";

  const thead = document.createElement("thead");
  thead.innerHTML = `<tr style="text-align: left; border-bottom: 2px solid #ccc;">
    <th style="padding: 8px;">ID</th>
    <th style="padding: 8px;">Topic</th>
    <th style="padding: 8px;">Status</th>
    <th style="padding: 8px;">Actions</th>
  </tr>`;

  const tbody = document.createElement("tbody");

  cases.forEach((c) => {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid #eee";
    
    const tdId = document.createElement("td");
    tdId.style.padding = "8px";
    tdId.textContent = c.id;
    
    const tdTopic = document.createElement("td");
    tdTopic.style.padding = "8px";
    tdTopic.textContent = c.topic || "Untitled";
    
    const tdStatus = document.createElement("td");
    tdStatus.style.padding = "8px";
    tdStatus.style.fontWeight = "bold";
    tdStatus.textContent = c.moderation_status;
    if (c.moderation_status === "visible") tdStatus.style.color = "green";
    if (c.moderation_status === "under_review") tdStatus.style.color = "orange";
    if (c.moderation_status === "removed") tdStatus.style.color = "red";
    
    const tdActions = document.createElement("td");
    tdActions.style.padding = "8px";
    tdActions.className = "admin-submission-actions"; // reuse existing flex/gap styles
    
    if (c.moderation_status === "visible") {
      tdActions.append(
        createModButton("Flag", c.id, "flag_for_review"),
        createModButton("Remove", c.id, "remove")
      );
    } else if (c.moderation_status === "under_review") {
      tdActions.append(
        createModButton("Restore", c.id, "restore"),
        createModButton("Remove", c.id, "remove")
      );
    } else if (c.moderation_status === "removed") {
      tdActions.append(createModButton("Restore", c.id, "restore"));
    }

    tr.append(tdId, tdTopic, tdStatus, tdActions);
    tbody.appendChild(tr);
  });

  table.append(thead, tbody);
  caseList.appendChild(table);
}

function createModButton(text, caseId, action) {
  const btn = document.createElement("button");
  btn.textContent = text;
  btn.addEventListener("click", () => {
    if (action === "restore") {
      executeModeration(caseId, action, null, btn);
    } else {
      const reason = window.prompt(`Reason to ${text} case #${caseId}? Type 'spam' or 'inappropriate'.`);
      if (!reason) return;
      if (reason !== "spam" && reason !== "inappropriate") {
        showMessage("Invalid reason. Must be 'spam' or 'inappropriate'.", "error");
        return;
      }
      executeModeration(caseId, action, reason, btn);
    }
  });
  return btn;
}

async function executeModeration(caseId, action, reason, button) {
  button.disabled = true;
  try {
    await apiRequest(`/api/admin/cases/${caseId}/moderation`, "PATCH", { action, reason });
    showMessage(`Case #${caseId} updated successfully.`, "success");
    await loadCases();
  } catch (error) {
    console.error("Moderation error:", error);
    showMessage(error.message, "error");
    button.disabled = false;
  }
}

async function initializeAdmin() {
  const {
    data: { session },
    error
  } = await supabase.auth.getSession();

  if (error || !session) {
    window.location.href = "./adminLogin.html";
    return;
  }

  accessToken = session.access_token;

  // The backend verifies the admin role again.
  await loadSubmissions();

  // Inside initializeAdmin, after await loadSubmissions(); add:
  await loadCases();

  await loadReports();
}

document.getElementById("refresh-btn").addEventListener(
  "click",
  loadSubmissions
);

document.getElementById("refresh-btn").addEventListener(
  "click",
  loadSubmissions
);

document.getElementById("refresh-cases-btn").addEventListener("click", loadCases);

document.getElementById("admin-signout-btn").addEventListener(
  "click",
  async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      showMessage(error.message, "error");
      return;
    }

    window.location.href = "./adminLogin.html";
  }
);

document.getElementById("refresh-reports-btn").addEventListener("click", loadReports);

const reportList = document.getElementById("report-list");

async function loadReports() {
  reportList.textContent = "Loading reports...";
  try {
    const result = await apiRequest("/api/admin/reports");
    renderReports(result.reports || []);
  } catch (error) {
    console.error("Loading reports failed:", error);
    reportList.textContent = "Unable to load reports.";
    showMessage(error.message, "error");
  }
}

function renderReports(reports) {
  reportList.replaceChildren();

  if (reports.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "No pending reports.";
    reportList.appendChild(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "admin-table";
  table.style.width = "100%";
  table.style.borderCollapse = "collapse";

  const thead = document.createElement("thead");
  thead.innerHTML = `<tr style="text-align: left; border-bottom: 2px solid #ccc;">
    <th style="padding: 8px;">Report ID</th>
    <th style="padding: 8px;">Target</th>
    <th style="padding: 8px;">Reason</th>
    <th style="padding: 8px;">Created</th>
    <th style="padding: 8px;">Actions</th>
  </tr>`;

  const tbody = document.createElement("tbody");

  reports.forEach((r) => {
    const tr = document.createElement("tr");
    tr.style.borderBottom = "1px solid #eee";

    const tdId = document.createElement("td");
    tdId.style.padding = "8px";
    tdId.textContent = r.id.slice(0, 8) + "..."; // short uuid

    const tdTarget = document.createElement("td");
    tdTarget.style.padding = "8px";
    tdTarget.textContent = `${r.target_type} #${r.target_id}`;

    const tdReason = document.createElement("td");
    tdReason.style.padding = "8px";
    tdReason.textContent = r.reason;

    const tdDate = document.createElement("td");
    tdDate.style.padding = "8px";
    tdDate.textContent = r.created_at ? new Date(r.created_at).toLocaleString() : "Unknown";

    const tdActions = document.createElement("td");
    tdActions.style.padding = "8px";
    tdActions.className = "admin-submission-actions";

    const dismissBtn = document.createElement("button");
    dismissBtn.textContent = "Dismiss";
    dismissBtn.addEventListener("click", () => {
      resolveReportUI(r.id, "dismissed", "no_action", dismissBtn);
    });

    const flagBtn = document.createElement("button");
    flagBtn.textContent = "Resolve (Flagged)";
    flagBtn.addEventListener("click", () => {
      resolveReportUI(r.id, "resolved", "flagged", flagBtn);
    });

    const removeBtn = document.createElement("button");
    removeBtn.textContent = "Resolve (Removed)";
    removeBtn.addEventListener("click", () => {
      resolveReportUI(r.id, "resolved", "removed", removeBtn);
    });

    tdActions.append(dismissBtn, flagBtn, removeBtn);
    tr.append(tdId, tdTarget, tdReason, tdDate, tdActions);
    tbody.appendChild(tr);
  });

  table.append(thead, tbody);
  reportList.appendChild(table);
}

async function resolveReportUI(reportId, status, decision, button) {
  const confirmed = window.confirm(
    `Mark this report as ${status} (${decision})?`
  );
  if (!confirmed) return;

  button.disabled = true;
  try {
    await apiRequest(`/api/admin/reports/${reportId}/resolve`, "PATCH", { status, decision });
    showMessage("Report updated.", "success");
    await loadReports();
  } catch (error) {
    console.error("Resolve report error:", error);
    showMessage(error.message, "error");
    button.disabled = false;
  }
}

initializeAdmin();