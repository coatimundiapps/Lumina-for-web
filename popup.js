/*
Lumina — Popup
- Multi-langue (i18n.js)
- Deux vues : Nettoyage et Détails
- Statistiques : mesuré / estimé clairement affiché
- Nettoyage par période (1h, 24h, 7d, Tout)
- Suppression des données d'un site isolé
*/
"use strict";

const I18N = window.LuminaI18n;
const t = (key, params) => I18N.t(key, params);
const formatSize = I18N.formatSize;
const $ = (id) => document.getElementById(id);

const dom = {
  statusDot: $("statusDot"),
  statusText: $("statusText"),
  themeBtn: $("themeBtn"),
  settingsBtn: $("settingsBtn"),

  tabClean: $("tabClean"),
  tabDetails: $("tabDetails"),
  tabTotal: $("tabTotal"),
  viewClean: $("viewClean"),
  viewDetails: $("viewDetails"),

  cleanButton: $("cleanButton"),
  ringValue: $("ringValue"),
  totalSize: $("totalSize"),
  cleanHeading: $("cleanHeading"),
  cleanHint: $("cleanHint"),
  cleanProgress: $("cleanProgress"),
  app: document.querySelector(".app"),

  optInactiveTabs: $("optInactiveTabs"),

  rangeGroup: $("rangeGroup"),
  cacheRangeNote: $("cacheRangeNote"),
  cleanMessages: $("cleanMessages"),

  detailsTotal: $("detailsTotal"),
  stackBar: $("stackBar"),
  sitesList: $("sitesList"),
  sitesStatus: $("sitesStatus"),

  footerDot: $("footerDot"),
  lastCleaned: $("lastCleaned"),
  version: $("version"),

  confirmOverlay: $("confirmOverlay"),
  confirmYes: $("confirmYes"),
  confirmNo: $("confirmNo"),
  confirmMessage: $("confirmMessage")
};

const RANGE_MS = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  all: 0
};

const RANGE_LABELS = {
  "1h": "range1h",
  "24h": "range24h",
  "7d": "range7d",
  all: "rangeAll"
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 58;

const state = {
  stats: null,
  range: "7d",
  busy: false,
  selected: {
    cache: true,
    cookies: false,
    history: true,
    temp: true
  },
  tabs: false,
  exceptions: [],
  update: null
};

const OPTION_INPUTS = {
  cache: "optCache",
  cookies: "optCookies",
  history: "optHistory",
  temp: "optTemp"
};

const OPTION_LABELS = {
  cache: "cardCache",
  cookies: "cardCookies",
  history: "cardHistory",
  temp: "cardTemp",
  closeTabs: "tabOptInactive"
};

// ── Utilitaires ───────────────────────────────────────────
function formatSizeShort(bytes) {
  const mo = (Number(bytes) || 0) / (1024 * 1024);
  if (mo <= 0) return "0";
  if (mo >= 10) return String(Math.round(mo));
  return mo.toFixed(1);
}

function sendToBackground(action, data = {}) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ action, ...data }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response) {
          reject(new Error("Empty response from service worker"));
          return;
        }
        if (response.error) {
          reject(new Error(response.error));
          return;
        }
        resolve(response);
      });
    } catch (error) {
      reject(error);
    }
  });
}

// ── Préférences ───────────────────────────────────────────
function loadPrefs(stored) {
  const prefs = stored?.popupPrefs;
  if (!prefs || typeof prefs !== "object") return;
  if (RANGE_MS[prefs.range] !== undefined) state.range = prefs.range;
  if (typeof prefs.tabs === "boolean") state.tabs = prefs.tabs;
  if (prefs.selected && typeof prefs.selected === "object") {
    for (const key of Object.keys(state.selected)) {
      if (typeof prefs.selected[key] === "boolean") state.selected[key] = prefs.selected[key];
    }
  }
}

function savePrefs() {
  chrome.storage.local.set({
    popupPrefs: {
      selected: { ...state.selected },
      tabs: state.tabs,
      range: state.range
    }
  });
}

// ── Confirmation ──────────────────────────────────────────
function showConfirm(message) {
  return new Promise((resolve) => {
    dom.confirmMessage.textContent = message;
    dom.confirmOverlay.classList.add("visible");

    let resolved = false;
    const previouslyFocused = document.activeElement;

    function finish(value) {
      if (resolved) return;
      resolved = true;
      dom.confirmYes.removeEventListener("click", onYes);
      dom.confirmNo.removeEventListener("click", onNo);
      document.removeEventListener("keydown", onKey);
      dom.confirmOverlay.classList.remove("visible");
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
      resolve(value);
    }

    function onYes() { finish(true); }
    function onNo() { finish(false); }
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    }

    dom.confirmYes.addEventListener("click", onYes);
    dom.confirmNo.addEventListener("click", onNo);
    document.addEventListener("keydown", onKey);
    dom.confirmNo.focus();
  });
}

// ── Rendu ─────────────────────────────────────────────────
function getBytes() {
  return state.stats?.bytes || { cache: 0, cookies: 0, history: 0, temp: 0, total: 0 };
}

function getSelectedBytes() {
  const bytes = getBytes();
  const excluded = state.stats?.excluded || {};
  let total = 0;
  for (const key of Object.keys(state.selected)) {
    if (!state.selected[key]) continue;
    total += Math.max(0, (bytes[key] || 0) - (excluded[key] || 0));
  }
  return total;
}

function isExceptionDomain(hostname) {
  const d = String(hostname || "").toLowerCase().replace(/^www\./, "");
  return (state.exceptions || []).some(
    (domain) => d === domain || d.endsWith(`.${domain}`)
  );
}

function sourceLabel(source) {
  return source === "measured" ? t("srcMeasured") : t("srcEstimated");
}

function renderSizes() {
  const bytes = getBytes();

  document.querySelectorAll("[data-size]").forEach((el) => {
    const key = el.getAttribute("data-size");
    el.textContent = formatSize(bytes[key]);
  });

  const sources = state.stats?.sources || {};
  document.querySelectorAll("[data-src]").forEach((el) => {
    const key = el.getAttribute("data-src");
    el.textContent = sourceLabel(sources[key]);
    el.className = `src-tag src-${sources[key] || "estimated"}`;
  });

  dom.totalSize.textContent = formatSizeShort(getSelectedBytes());
  dom.tabTotal.textContent = formatSize(bytes.total);
  dom.detailsTotal.textContent = formatSize(bytes.total);
}

function renderRing() {
  const bytes = getBytes();
  const selected = getSelectedBytes();
  let ratio = bytes.total > 0 ? selected / bytes.total : 0;
  ratio = Math.max(0.06, Math.min(1, ratio));

  dom.ringValue.style.strokeDasharray = String(RING_CIRCUMFERENCE);
  dom.ringValue.style.strokeDashoffset = String(
    RING_CIRCUMFERENCE * (1 - ratio)
  );
}

function renderStackBar() {
  const bytes = getBytes();
  const total = bytes.total || 1;

  dom.stackBar.querySelectorAll("[data-seg]").forEach((seg) => {
    const key = seg.getAttribute("data-seg");
    const pct = Math.max(0, Math.min(100, ((bytes[key] || 0) / total) * 100));
    seg.style.width = `${pct}%`;
  });
}

function renderSites() {
  dom.sitesList.replaceChildren();

  const sites = state.stats?.sites || [];

  if (sites.length === 0) {
    const empty = document.createElement("p");
    empty.className = "sites-empty";
    empty.textContent = t("sitesEmpty");
    dom.sitesList.appendChild(empty);
    return;
  }

  for (const site of sites) {
    const row = document.createElement("div");
    row.className = "site-row";

    const info = document.createElement("div");
    info.className = "site-info";

    const domain = document.createElement("div");
    domain.className = "site-domain";
    domain.textContent = site.domain;
    domain.title = site.domain;

    const kind = document.createElement("div");
    kind.className = "site-kind";
    kind.textContent = site.cookieCount > 0
      ? `${t("siteKindEst")} · ${t("siteKindCookies")}`
      : t("siteKindEst");

    const sub = document.createElement("div");
    sub.className = "site-sub";
    sub.appendChild(kind);

    const kept = isExceptionDomain(site.domain);
    if (kept) {
      const tag = document.createElement("span");
      tag.className = "site-kept";
      tag.textContent = t("siteKept");
      sub.appendChild(tag);
    }

    info.append(domain, sub);

    const size = document.createElement("span");
    size.className = "site-size";
    size.textContent = formatSize(site.bytes);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "site-del";
    del.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/>' +
      '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
      '<path d="M10 11v6"/><path d="M14 11v6"/></svg>';

    if (kept) {
      del.disabled = true;
      del.title = t("siteKeptTitle");
      del.setAttribute("aria-label", t("siteKeptTitle"));
    } else {
      del.title = t("siteDeleteTitle");
      del.setAttribute("aria-label", t("siteDeleteAria", { domain: site.domain }));
      del.addEventListener("click", () => deleteSite(site.domain, del));
    }

    row.append(info, size, del);
    dom.sitesList.appendChild(row);
  }
}

function updateFooter() {
  chrome.storage.local.get(["lastCleaned"], (result) => {
    const last = result.lastCleaned;
    if (!last) {
      dom.lastCleaned.textContent = t("footerNever");
      dom.footerDot.classList.remove("done");
      return;
    }
    dom.lastCleaned.textContent = t("footerPrefix", { time: relativeTime(last) });
    dom.footerDot.classList.add("done");
  });
}

function relativeTime(timestamp) {
  const diff = Date.now() - timestamp;
  if (diff < 60 * 1000) return t("timeNow");
  const minutes = Math.round(diff / 60000);
  if (minutes < 60) return t("timeMin", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return t(hours > 1 ? "timeHourMany" : "timeHourOne", { n: hours });
  }
  const days = Math.round(hours / 24);
  if (days < 30) {
    return t(days > 1 ? "timeDayMany" : "timeDayOne", { n: days });
  }
  return new Date(timestamp).toLocaleDateString(I18N.locale, {
    day: "numeric",
    month: "short"
  });
}

function renderStatus() {
  const bytes = getBytes();
  const hasData = bytes.total > 0;

  if (state.busy) return;

  if (hasData) {
    dom.statusText.textContent = t("statusOpt");
    dom.statusDot.classList.remove("clean");
  } else {
    dom.statusText.textContent = t("statusClean");
    dom.statusDot.classList.add("clean");
  }
  dom.statusText.classList.toggle("clean", !hasData);

  dom.cleanHeading.textContent = hasData ? t("headingReady") : t("headingNoData");
  dom.cleanHint.textContent = hasData ? t("hintClick") : t("hintNoData");
}

function renderOptions() {
  for (const [key, id] of Object.entries(OPTION_INPUTS)) {
    const input = $(id);
    if (input) input.checked = Boolean(state.selected[key]);
  }
  dom.optInactiveTabs.checked = state.tabs;

  dom.rangeGroup.querySelectorAll(".range").forEach((btn) => {
    const active = btn.getAttribute("data-range") === state.range;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  const showCacheNote = Boolean(state.selected.cache) && state.range !== "all";
  dom.cacheRangeNote.classList.toggle("hidden", !showCacheNote);
}

function renderAll() {
  renderOptions();
  renderSizes();
  renderRing();
  renderStackBar();
  renderSites();
  renderStatus();
}

async function loadStats() {
  const [statsResult, exceptionsResult] = await Promise.allSettled([
    sendToBackground("getStats"),
    sendToBackground("getExceptions")
  ]);
  if (statsResult.status === "fulfilled") {
    state.stats = statsResult.value;
  } else {
    console.error("Stats error:", statsResult.reason);
  }
  if (exceptionsResult.status === "fulfilled") {
    state.exceptions = Array.isArray(exceptionsResult.value.exceptions)
      ? exceptionsResult.value.exceptions
      : [];
  } else {
    console.error("Exceptions error:", exceptionsResult.reason);
  }
  renderAll();
  updateFooter();
}

// ── Vues ──────────────────────────────────────────────────
function setView(view) {
  const showClean = view === "clean";
  dom.viewClean.classList.toggle("hidden", !showClean);
  dom.viewDetails.classList.toggle("hidden", showClean);

  dom.tabClean.classList.toggle("active", showClean);
  dom.tabClean.setAttribute("aria-selected", String(showClean));
  dom.tabDetails.classList.toggle("active", !showClean);
  dom.tabDetails.setAttribute("aria-selected", String(!showClean));
}

// ── Messages de nettoyage ─────────────────────────────────
function addMessage(text, type = "") {
  const line = document.createElement("div");
  line.className = `msg ${type}`.trim();

  const dot = document.createElement("span");
  dot.className = "msg-dot";

  const span = document.createElement("span");
  span.textContent = text;

  line.append(dot, span);
  dom.cleanMessages.appendChild(line);
  return line;
}

function clearMessages() {
  dom.cleanMessages.replaceChildren();
  dom.cleanMessages.classList.add("hidden");
  dom.viewClean.classList.remove("result-mode");
}

function showMessages() {
  dom.cleanMessages.classList.remove("hidden");
}

function summaryText(key, value) {
  const label = t(OPTION_LABELS[key] || key);

  if (value && typeof value === "object" && value.error) {
    return t("msgStepError", { label });
  }

  if (key === "cookies") {
    return t(value === 1 ? "msgCookieOne" : "msgCookieMany", { count: value });
  }

  if (key === "history") {
    return t(value === 1 ? "msgHistOne" : "msgHistMany", { count: value });
  }

  if (key === "closeTabs") {
    return t(value === 1 ? "msgTabOne" : "msgTabMany", { count: value });
  }

  if (key === "cache") return t("msgCache");
  if (key === "temp") return t("msgTemp");

  return label;
}

// ── Nettoyage ─────────────────────────────────────────────
async function performCleanup() {
  if (state.busy) return;

  const options = {
    cache: state.selected.cache,
    cookies: state.selected.cookies,
    history: state.selected.history,
    temp: state.selected.temp,
    closeTabs: state.tabs
  };

  const activeKeys = Object.entries(options)
    .filter(([, value]) => value)
    .map(([key]) => key);

  if (activeKeys.length === 0) {
    clearMessages();
    dom.cleanHeading.textContent = t("headingNoOption");
    dom.cleanHint.textContent = t("msgNoOption");
    return;
  }

  const rangeMs = RANGE_MS[state.range] || 0;
  const since = rangeMs > 0 ? Date.now() - rangeMs : 0;

  const warnings = [];
  if (options.cookies) warnings.push(t("warnCookies"));
  if (options.history) warnings.push(t("warnHistory"));
  if (options.closeTabs) {
    let tabCount = null;
    try {
      tabCount = (await sendToBackground("previewCloseTabs", { since })).count;
    } catch (error) {
      console.error("Preview tabs error:", error);
    }
    if (tabCount === null) {
      warnings.push(t("warnTabs"));
    } else if (tabCount > 0) {
      warnings.push(t(tabCount === 1 ? "warnTabsOne" : "warnTabsMany", { count: tabCount }));
    }
  }

  if (warnings.length > 0) {
    const rangeLabel = t(RANGE_LABELS[state.range]);
    const scope = state.range === "all"
      ? t("scopeAll")
      : t("scopeRange", { range: rangeLabel });
    const message = t("confirmClean", { list: warnings.join(", "), scope });
    if (!(await showConfirm(message))) return;
  }

  state.busy = true;
  dom.cleanButton.classList.add("busy");
  dom.cleanButton.disabled = true;
  dom.app.classList.add("cleaning");
  dom.cleanProgress.classList.remove("hidden");
  dom.cleanHeading.textContent = t("headingCleaning");
  dom.cleanHint.textContent = t("hintCleaning");

  clearMessages();
  showMessages();
  dom.viewClean.classList.add("result-mode");

  const optionLabel = (key) => t(OPTION_LABELS[key] || key);

  const pendingLines = new Map();
  for (const key of activeKeys) {
    pendingLines.set(key, addMessage(`${optionLabel(key)}...`, "pending"));
  }

  const progressListener = (message) => {
    if (!message || message.action !== "progress") return;
    const line = pendingLines.get(message.step);
    if (!line) return;

    if (message.state === "error") {
      line.classList.remove("pending");
      line.classList.add("error");
      line.querySelector("span:last-child").textContent = t("msgStepError", {
        label: optionLabel(message.step)
      });
    } else if (message.done) {
      line.classList.remove("pending");
      line.querySelector("span:last-child").textContent = optionLabel(message.step);
    }
  };

  chrome.runtime.onMessage.addListener(progressListener);

  const freedBefore = getSelectedBytes();

  try {
    const response = await sendToBackground("clearData", { options, since });

    pendingLines.forEach((line, key) => {
      line.classList.remove("pending");
      const value = response.summary?.[key];
      const isError = Boolean(value && typeof value === "object" && value.error);
      line.classList.toggle("error", isError);
      line.querySelector("span:last-child").textContent = summaryText(key, value);
    });

    await loadStats();

    if (response.success) {
      dom.cleanHeading.textContent = t("headingDone");
      dom.cleanHint.textContent = t("hintFreed", { size: formatSize(freedBefore) });
    } else if (response.partial) {
      dom.cleanHeading.textContent = t("headingPartial");
      dom.cleanHint.textContent = t("hintPartial");
    } else {
      dom.cleanHeading.textContent = t("headingError");
      dom.cleanHint.textContent = t("hintError");
    }
  } catch (error) {
    dom.cleanHeading.textContent = t("headingError");
    dom.cleanHint.textContent = error.message || t("hintError");
  } finally {
    chrome.runtime.onMessage.removeListener(progressListener);
    state.busy = false;
    dom.cleanButton.classList.remove("busy");
    dom.cleanButton.disabled = false;
    dom.app.classList.remove("cleaning");
    dom.cleanProgress.classList.add("hidden");
  }
}

// ── Suppression d'un site ─────────────────────────────────
function setSitesStatus(text) {
  dom.sitesStatus.textContent = text;
  dom.sitesStatus.classList.toggle("hidden", !text);
}

async function deleteSite(domain, button) {
  if (state.busy) return;

  const confirmed = await showConfirm(t("confirmSite", { domain }));
  if (!confirmed) return;

  button.disabled = true;
  setSitesStatus("");

  try {
    await sendToBackground("clearSite", { domain });
    await loadStats();
    updateFooter();
  } catch (error) {
    console.error("Site delete error:", error);
    setSitesStatus(t("siteDeleteFail", { reason: error?.message || "" }));
    button.disabled = false;
  }
}

// ── Dashboard ─────────────────────────────────────────────
function openDashboard() {
  const url = chrome.runtime.getURL("dashboard.html");
  chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError) {
      chrome.tabs.create({ url });
      return;
    }
    const existing = (tabs || []).find((tab) => tab.url === url && tab.id !== undefined);
    if (existing) {
      chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId !== undefined) {
        chrome.windows.update(existing.windowId, { focused: true });
      }
    } else {
      chrome.tabs.create({ url });
    }
  });
}

// ── Mises à jour (pastille sur la roue crantée) ───────────
function renderUpdateBadge() {
  const update = state.update;
  const release = update?.release;
  const showBadge = Boolean(release && release.version !== update.dismissedVersion);
  dom.settingsBtn.classList.toggle("has-update", showBadge);
  const label = showBadge
    ? `${t("dashboardTitle")} — ${t("updateStatusAvailable", { version: release.version })}`
    : t("dashboardTitle");
  dom.settingsBtn.title = label;
  dom.settingsBtn.setAttribute("aria-label", label);
}

async function refreshUpdate() {
  try {
    state.update = await sendToBackground("checkUpdate");
  } catch (error) {
    console.error("Update check error:", error);
  }
  renderUpdateBadge();
}

// ── Thème ─────────────────────────────────────────────────
function applyTheme(dark) {
  document.body.classList.toggle("dark", dark);
}

// ── Initialisation ────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  await I18N.load();
  I18N.apply();
  document.documentElement.lang = I18N.lang;

  dom.version.textContent = `v${chrome.runtime.getManifest().version}`;

  const stored = await chrome.storage.local.get(["darkTheme", "popupPrefs"]);
  applyTheme(Boolean(stored.darkTheme));
  loadPrefs(stored);

  dom.tabClean.addEventListener("click", () => setView("clean"));
  dom.tabDetails.addEventListener("click", () => setView("details"));

  for (const [key, id] of Object.entries(OPTION_INPUTS)) {
    const input = $(id);
    if (!input) continue;
    input.addEventListener("change", () => {
      state.selected[key] = input.checked;
      savePrefs();
      renderOptions();
      renderSizes();
      renderRing();
    });
  }

  dom.optInactiveTabs.addEventListener("change", () => {
    state.tabs = dom.optInactiveTabs.checked;
    savePrefs();
    renderOptions();
  });

  dom.rangeGroup.addEventListener("click", (event) => {
    const btn = event.target.closest(".range");
    if (!btn) return;
    state.range = btn.getAttribute("data-range");
    savePrefs();
    renderOptions();
  });

  dom.cleanButton.addEventListener("click", performCleanup);

  dom.settingsBtn.addEventListener("click", openDashboard);

  dom.themeBtn.addEventListener("click", () => {
    const dark = !document.body.classList.contains("dark");
    applyTheme(dark);
    chrome.storage.local.set({ darkTheme: dark });
  });

  renderAll();
  await loadStats();
  refreshUpdate();

  setInterval(updateFooter, 60000);
});
