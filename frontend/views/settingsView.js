import { getNotifyPrefs, setNotifyPrefs } from "../lib/notifications.js";
import { navigate } from "../router.js";

export function mount(container) {
  const prefs = getNotifyPrefs();
  container.innerHTML = `
    <div class="profile-page">
      <p class="profile-hero__eyebrow">Living Archive</p>
      <h1 class="profile-hero__name">Notification preferences</h1>
      <p class="page-lead">These stay on this device. They control Home toasts, not email.</p>
      <form id="notify-form" class="settings-form">
        <label class="settings-toggle">
          <input type="checkbox" id="pref-ingest" ${prefs.ingest ? "checked" : ""} />
          <span>Archive ingest — when stewards add new cases from the firehose</span>
        </label>
        <label class="settings-toggle">
          <input type="checkbox" id="pref-highgap" ${prefs.highGap ? "checked" : ""} />
          <span>High-gap opportunities — unclaimed cases at or above the gap threshold</span>
        </label>
        <p id="settings-saved" class="settings-saved" hidden>Saved</p>
      </form>
      <button type="button" class="btn-ghost text-sm" id="settings-back">← Back to profile</button>
    </div>
  `;

  const save = () => {
    setNotifyPrefs({
      ingest: Boolean(document.getElementById("pref-ingest")?.checked),
      highGap: Boolean(document.getElementById("pref-highgap")?.checked),
    });
    const note = document.getElementById("settings-saved");
    if (note) {
      note.hidden = false;
      setTimeout(() => {
        note.hidden = true;
      }, 1200);
    }
  };

  document.getElementById("pref-ingest")?.addEventListener("change", save);
  document.getElementById("pref-highgap")?.addEventListener("change", save);
  document.getElementById("settings-back")?.addEventListener("click", () => navigate("profile"));

  return () => {};
}
