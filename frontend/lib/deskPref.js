const KEY = "blemap-desk";
const NAV_KEY = "blemap-nav-collapsed";
const DESK_EVENT = "blemap:desk-changed";

export function readDesk() {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
}

export function writeDesk(id) {
  const next = id || "";
  if (readDesk() === next) return;
  try {
    if (next) localStorage.setItem(KEY, next);
    else localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DESK_EVENT, { detail: { desk: next } })
    );
  }
}

export function onDeskChanged(fn) {
  if (typeof window === "undefined") return () => {};
  const handler = (e) => fn(e.detail?.desk || "");
  window.addEventListener(DESK_EVENT, handler);
  return () => window.removeEventListener(DESK_EVENT, handler);
}

export function readNavCollapsed() {
  try {
    const v = localStorage.getItem(NAV_KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    /* ignore */
  }
  return typeof window !== "undefined" && window.innerWidth < 960;
}

export function writeNavCollapsed(collapsed) {
  try {
    localStorage.setItem(NAV_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}
