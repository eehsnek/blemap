import { supabase } from "./supabaseClient.js";
import { mountNav } from "./nav.js";
import { apiFetch } from "./api.js";
import {
  parseRoute,
  navigate,
  onRouteChange,
  startAppRouter,
  clearRoute,
  setPageTitle,
  isPublicAuthRoute,
} from "./router.js";
import * as authView from "./views/authView.js";
import * as stewardAuthView from "./views/stewardAuthView.js";
import { startRealtime, stopRealtime } from "./lib/realtime.js";
import {
  captureRecoveryFromUrl,
  isPasswordRecoveryPending,
  clearPasswordRecovery,
  setAuthHint,
} from "./lib/authSafety.js";
import { matchLoginWorkspace } from "./lib/authWorkspace.js";
import { initialsFromName } from "./util.js";

const bootScreen = document.getElementById("boot-screen");
const authScreen = document.getElementById("auth-screen");
const stewardAuthScreen = document.getElementById("steward-auth-screen");
const appShell = document.getElementById("app-shell");
const mainContent = document.getElementById("main-content");
const authStatus = document.getElementById("auth-status");
const adminBadge = document.getElementById("admin-badge");
const healthBadge = document.getElementById("health-badge");

let viewCleanup = null;
let authMounted = false;
let stewardAuthMounted = false;
let stewardAuthCleanup = null;
let isAuthenticated = false;
let isAdmin = false;
let pendingReturnRoute = null;

const VIEW_LOADERS = {
  home: () => import("./views/homeView.js"),
  submit: () => import("./views/submitView.js"),
  matrix: () => import("./views/matrixView.js"),
  prospector: () => import("./views/prospectorView.js"),
  profile: () => import("./views/profileView.js"),
  settings: () => import("./views/settingsView.js"),
  admin: () => import("./views/adminView.js"),
  case: () => import("./views/caseView.js"),
};

function hideAllShells() {
  if (bootScreen) bootScreen.style.display = "none";
  if (authScreen) authScreen.style.display = "none";
  if (stewardAuthScreen) stewardAuthScreen.style.display = "none";
  if (appShell) appShell.style.display = "none";
}

function showBootOnly() {
  hideAllShells();
  if (bootScreen) bootScreen.style.display = "flex";
}

function showAuthOnly() {
  hideAllShells();
  if (authScreen) authScreen.style.display = "block";
  document.title = "Sign In · BleMap";
  stewardAuthCleanup?.();
  stewardAuthCleanup = null;
  stewardAuthMounted = false;

  if (!authMounted) {
    viewCleanup?.();
    viewCleanup = authView.mount(authScreen);
    authMounted = true;
  } else {
    authView.syncAuthPanel(parseRoute().name);
  }
}

function showStewardAuthOnly() {
  hideAllShells();
  if (stewardAuthScreen) stewardAuthScreen.style.display = "block";
  document.title = "Steward Sign-In · BleMap";
  setPageTitle("steward-login");
  authMounted = false;

  if (!stewardAuthMounted) {
    stewardAuthCleanup?.();
    stewardAuthCleanup = stewardAuthView.mount(stewardAuthScreen);
    stewardAuthMounted = true;
  }
}

function showAppOnly() {
  hideAllShells();
  if (appShell) appShell.style.display = "flex";
  authMounted = false;
  stewardAuthMounted = false;
  stewardAuthCleanup?.();
  stewardAuthCleanup = null;
}

function updateAdminBadge() {
  if (!adminBadge) return;
  adminBadge.classList.toggle("hidden", !isAdmin);
  adminBadge.setAttribute("aria-hidden", isAdmin ? "false" : "true");
}

async function updateAuthStatus() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let label = user?.email || "Signed in";
  try {
    const me = await apiFetch("/me");
    isAdmin = Boolean(me?.isAdmin);
    label = me?.username || me?.email || label;
  } catch {
    isAdmin = false;
  }
  if (authStatus) {
    authStatus.textContent = label;
    authStatus.title = user?.email || label;
  }
  const avatar = document.getElementById("account-avatar");
  if (avatar) avatar.textContent = initialsFromName(label);
  updateAdminBadge();
}

async function updateHealthBadge() {
  if (!healthBadge) return;
  try {
    const res = await fetch("/health");
    const h = await res.json();
    const store = h.store || "?";
    const connected = Boolean(h.supabase?.configured) && store === "supabase" && h.ok;
    const gem = h.gemini?.status || (h.gemini?.configured ? "gemini" : "no-gemini");
    healthBadge.textContent = connected
      ? "Supabase connected"
      : store === "memory"
        ? "Env: local memory"
        : "Store disconnected";
    healthBadge.title = `store=${store}; supabase.configured=${h.supabase?.configured}; gemini=${gem}; ok=${h.ok}`;
    healthBadge.dataset.ok = connected ? "1" : "0";
    healthBadge.classList.toggle("health-badge--ok", connected);
    healthBadge.classList.toggle("health-badge--warn", !h.ok || store === "memory");
  } catch {
    healthBadge.textContent = "Store disconnected";
    healthBadge.dataset.ok = "0";
    healthBadge.classList.add("health-badge--warn");
    healthBadge.classList.remove("health-badge--ok");
  }
}

function setMainLoading(loading) {
  if (!mainContent) return;
  mainContent.classList.toggle("main-loading", loading);
}

async function renderRoute(route) {
  if (route.name === "login" || route.name === "register") {
    navigate("home");
    return;
  }

  if (route.name === "forgot-password" || route.name === "reset-password") {
    showAuthOnly();
    authView.syncAuthPanel(route.name);
    return;
  }

  if (route.name === "steward-login") {
    if (isAdmin) {
      navigate("admin");
      return;
    }
    // Non-steward community session should not land on the desk
    navigate("home");
    return;
  }

  if (route.name === "admin" && !isAdmin) {
    navigate("home");
    return;
  }

  setPageTitle(route.name);
  viewCleanup?.();
  viewCleanup = null;

  mountNav(
    "app-nav",
    route.name === "case" ? "admin" : route.name,
    {
      isAdmin,
      section: route.params?.section || "queue",
    }
  );

  const loadView = VIEW_LOADERS[route.name];
  if (!loadView) {
    mainContent.innerHTML = `<p>Unknown page</p>`;
    return;
  }

  mainContent.classList.remove("main-content--wide");
  if (route.name === "matrix") {
    mainContent.classList.add("main-content--wide");
  }

  setMainLoading(true);
  try {
    const view = await loadView();
    if (route.name === "case") {
      viewCleanup = await view.mount(mainContent, route.params);
    } else if (route.name === "admin") {
      viewCleanup = await view.mount(mainContent, {
        section: route.params?.section || "queue",
      });
    } else {
      viewCleanup = await view.mount(mainContent);
    }
    document.getElementById("js-error").style.display = "none";
  } catch (err) {
    console.error("[BleMap] view load failed", err);
    mainContent.innerHTML = `<p class="page-lead" style="color:#ffb779">Could not load this page: ${err.message}</p>`;
    window.__blemapShowError?.(err.message);
  } finally {
    setMainLoading(false);
  }
}

const SESSION_TIMEOUT_MS = 4000;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]);
}

async function requireSession() {
  try {
    const { data } = await withTimeout(
      supabase.auth.getSession(),
      SESSION_TIMEOUT_MS,
      "Auth check"
    );
    return data.session ?? null;
  } catch (err) {
    console.warn("[BleMap]", err.message);
    return null;
  }
}

let stopRealtimeFn = null;

async function rejectWrongWorkspace(hint, { steward = false } = {}) {
  setAuthHint(hint);
  isAuthenticated = false;
  isAdmin = false;
  updateAdminBadge();
  stopRealtime();
  stopRealtimeFn = null;
  try {
    await supabase.auth.signOut();
  } catch {
    /* ignore */
  }
  exitToAuth({ steward });
}

async function enterAuthenticatedApp({
  forceHome = false,
  forceAdmin = false,
} = {}) {
  if (isPasswordRecoveryPending()) {
    showAuthOnly();
    authView.syncAuthPanel("reset-password");
    return;
  }

  await updateAuthStatus();

  const intended = forceAdmin ? "steward" : forceHome ? "community" : null;
  if (intended) {
    const match = matchLoginWorkspace({ intended, isAdmin });
    if (!match.ok) {
      await rejectWrongWorkspace(match.hint, {
        steward: intended === "steward",
      });
      return;
    }
  }

  isAuthenticated = true;
  updateHealthBadge();
  stopRealtimeFn?.();
  stopRealtimeFn = startRealtime();

  const hashRoute = window.location.hash ? parseRoute() : null;
  const stored = pendingReturnRoute;
  pendingReturnRoute = null;

  if (forceAdmin || (isAdmin && stored?.name === "admin")) {
    const section =
      hashRoute?.name === "admin"
        ? hashRoute.params?.section
        : stored?.name === "admin"
          ? stored.params?.section
          : undefined;
    startAppRouter({
      name: "admin",
      params: section ? { section } : {},
    });
  } else if (forceHome) {
    startAppRouter({ name: "home", params: {} });
  } else if (stored && stored.name !== "steward-login" && stored.name !== "admin") {
    startAppRouter(stored);
  } else if (
    hashRoute &&
    !isPublicAuthRoute(hashRoute.name) &&
    hashRoute.name !== "steward-login" &&
    hashRoute.name !== "admin"
  ) {
    startAppRouter(hashRoute);
  } else {
    startAppRouter({ name: "home", params: {} });
  }

  await handleRouteChange(parseRoute());
}

async function handleSignOut() {
  const wasAdminDesk = parseRoute().name === "admin";
  closeAccountMenu();
  await supabase.auth.signOut();
  exitToAuth({ steward: wasAdminDesk });
}

function closeAccountMenu() {
  const menu = document.getElementById("account-menu");
  const chip = document.getElementById("account-chip");
  menu?.classList.add("hidden");
  chip?.setAttribute("aria-expanded", "false");
}

function wireAccountMenu() {
  const chip = document.getElementById("account-chip");
  const menu = document.getElementById("account-menu");
  const wrap = document.getElementById("account-chip-wrap");
  if (!chip || !menu || chip.dataset.wired === "1") return;
  chip.dataset.wired = "1";

  chip.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const willOpen = menu.classList.contains("hidden");
    menu.classList.toggle("hidden", !willOpen);
    chip.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });

  menu.querySelectorAll("[data-account-route]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeAccountMenu();
      navigate(btn.dataset.accountRoute);
    });
  });
  document.getElementById("account-signout")?.addEventListener("click", () => {
    void handleSignOut();
  });

  document.addEventListener("click", (e) => {
    if (wrap && !wrap.contains(e.target)) closeAccountMenu();
  });
}

function exitToAuth({ steward = false } = {}) {
  isAuthenticated = false;
  isAdmin = false;
  updateAdminBadge();
  authMounted = false;
  stewardAuthMounted = false;
  stopRealtime();
  stopRealtimeFn = null;
  viewCleanup?.();
  viewCleanup = null;

  if (steward) {
    navigate("steward-login");
    showStewardAuthOnly();
    return;
  }

  clearRoute();
  showAuthOnly();
}

async function handleRouteChange(route) {
  if (route.name === "steward-login") {
    const session = await requireSession();
    if (session) {
      await updateAuthStatus();
      const match = matchLoginWorkspace({ intended: "steward", isAdmin });
      if (match.ok) {
        await enterAuthenticatedApp({ forceAdmin: true });
        return;
      }
      await rejectWrongWorkspace(match.hint, { steward: true });
      return;
    }
    showStewardAuthOnly();
    return;
  }

  if (
    route.name === "login" ||
    route.name === "register" ||
    route.name === "forgot-password" ||
    route.name === "reset-password"
  ) {
    const recovery = isPasswordRecoveryPending() || route.name === "reset-password";
    if (recovery) {
      showAuthOnly();
      authView.syncAuthPanel("reset-password");
      return;
    }
    const session = await requireSession();
    if (session && route.name !== "forgot-password") {
      await updateAuthStatus();
      const match = matchLoginWorkspace({
        intended: "community",
        isAdmin,
      });
      if (!match.ok) {
        await rejectWrongWorkspace(match.hint);
        return;
      }
      await enterAuthenticatedApp({ forceHome: true });
      return;
    }
    showAuthOnly();
    authView.syncAuthPanel(route.name);
    return;
  }

  const session = await requireSession();
  if (!session) {
    if (window.location.hash && !isPublicAuthRoute(route.name)) {
      pendingReturnRoute = route;
    }
    if (route.name === "admin") {
      exitToAuth({ steward: true });
      return;
    }
    exitToAuth();
    return;
  }

  if (!isAuthenticated) {
    await enterAuthenticatedApp({ forceHome: false });
    return;
  }

  showAppOnly();
  await renderRoute(route);
}

async function init() {
  captureRecoveryFromUrl();
  onRouteChange(handleRouteChange);

  const initial = parseRoute();
  const openSteward = initial.name === "steward-login";
  const recovery = isPasswordRecoveryPending() || initial.name === "reset-password";

  supabase.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      try {
        sessionStorage.setItem("blemap-password-recovery", "1");
      } catch {
        /* ignore */
      }
      showAuthOnly();
      authView.syncAuthPanel("reset-password");
      return;
    }
    // Do not auto-enter on SIGNED_IN — login views check admin vs community first.
    if (event === "SIGNED_OUT" && isAuthenticated) {
      const steward =
        parseRoute().name === "steward-login" ||
        parseRoute().name === "admin";
      exitToAuth({ steward });
    }
  });

  if (recovery) {
    showAuthOnly();
    authView.syncAuthPanel("reset-password");
    if (window.location.hash.includes("access_token")) {
      history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#/reset-password`
      );
    }
  } else if (openSteward) {
    if (window.location.hash && !isPublicAuthRoute(initial.name)) {
      pendingReturnRoute = initial;
    }
    showStewardAuthOnly();
  } else {
    if (window.location.hash && !isPublicAuthRoute(initial.name)) {
      pendingReturnRoute = initial;
    }
    if (!window.location.hash.includes("access_token")) {
      clearRoute();
    }
    showAuthOnly();
  }

  if (recovery) {
    window.addEventListener("blemap:authenticated", () => {
      clearPasswordRecovery();
      void enterAuthenticatedApp({ forceHome: true });
    });
    window.addEventListener("blemap:steward-authenticated", () => {
      clearPasswordRecovery();
      void enterAuthenticatedApp({ forceAdmin: true });
    });
    document.getElementById("signout-btn")?.addEventListener("click", () => {
      void handleSignOut();
    });
    wireAccountMenu();
    return;
  }

  const session = await requireSession();

  if (isPasswordRecoveryPending()) {
    showAuthOnly();
    authView.syncAuthPanel("reset-password");
  } else if (session) {
    await updateAuthStatus();
    if (openSteward || initial.name === "admin") {
      const match = matchLoginWorkspace({ intended: "steward", isAdmin });
      if (match.ok) {
        await enterAuthenticatedApp({ forceAdmin: true });
      } else {
        await rejectWrongWorkspace(match.hint, { steward: openSteward });
      }
    } else {
      const match = matchLoginWorkspace({
        intended: "community",
        isAdmin,
      });
      if (!match.ok) {
        await rejectWrongWorkspace(match.hint);
      } else {
        await enterAuthenticatedApp({ forceHome: true });
      }
    }
  }

  window.addEventListener("blemap:authenticated", () => {
    clearPasswordRecovery();
    void enterAuthenticatedApp({ forceHome: true });
  });

  window.addEventListener("blemap:steward-authenticated", () => {
    clearPasswordRecovery();
    void enterAuthenticatedApp({ forceAdmin: true });
  });

  document.getElementById("signout-btn")?.addEventListener("click", () => {
    void handleSignOut();
  });
  wireAccountMenu();

  window.addEventListener("hashchange", () => {
    if (
      !isAuthenticated &&
      parseRoute().name === "steward-login" &&
      stewardAuthScreen?.style.display !== "block"
    ) {
      showStewardAuthOnly();
    }
  });
}

function showFatalError(err) {
  console.error("[BleMap]", err);
  if (bootScreen) {
    showBootOnly();
    bootScreen.innerHTML = `
      <p class="boot-title" style="color:#ffb779">BleMap</p>
      <p class="boot-sub" style="color:#e5e2e1;max-width:20rem;text-align:center;padding:0 1.5rem">Could not start the app. Hard refresh (Cmd+Shift+R).</p>
      <p class="boot-sub" style="font-size:0.75rem">${err?.message || "Unknown error"}</p>
    `;
  }
}

init()
  .then(() => {
    const errEl = document.getElementById("js-error");
    if (errEl) errEl.style.display = "none";
  })
  .catch((err) => {
    showFatalError(err);
    authView.wireAuthUi(authScreen);
    window.__blemapShowError?.(err?.message || "Failed to start");
  });
