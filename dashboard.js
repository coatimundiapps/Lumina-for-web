/*
Lumina — Dashboard
- Exceptions de sites
- Nettoyage automatique (fermeture d'onglet, démarrage du navigateur)
- Historique local des nettoyages + réinitialisation des statistiques
- Mises à jour (GitHub Releases)
*/
"use strict";

const I18N = window.LuminaI18n;
const t = (key, params) => I18N.t(key, params);
const formatSize = I18N.formatSize;
const $ = (id) => document.getElementById(id);

const RELEASES_URL = "https://github.com/coatimundiapps/Lumina-for-web/releases";

const dom = {
  version: $("version"),
  langSelect: $("langSelect"),
  themeBtn: $("themeBtn"),

  exceptionForm: $("exceptionForm"),
  exceptionInput: $("exceptionInput"),
  exceptionAdd: $("exceptionAdd"),
  exceptionError: $("exceptionError"),
  exceptionsList: $("exceptionsList"),
  exceptionsEmpty: $("exceptionsEmpty"),

  autoTabClose: $("autoTabClose"),
  autoStartup: $("autoStartup"),
  autoNotify: $("autoNotify"),
  autoSchedule: $("autoSchedule"),
  autoPeriod: $("autoPeriod"),
  autoOpts: {
    cache: $("autoOptCache"),
    cookies: $("autoOptCookies"),
    history: $("autoOptHistory"),
    temp: $("autoOptTemp"),
    closeTabs: $("autoOptCloseTabs")
  },
  autoError: $("autoError"),

  resetStatsBtn: $("resetStatsBtn"),
  historyList: $("historyList"),
  historyEmpty: $("historyEmpty"),
  historyError: $("historyError"),

  updateCurrent: $("updateCurrent"),
  updateStatus: $("updateStatus"),
  updateChecked: $("updateChecked"),
  updateActions: $("updateActions"),
  updateDownload: $("updateDownload"),
  updateLater: $("updateLater"),
  updateCheck: $("updateCheck"),
  updateGithub: $("updateGithub"),

  confirmOverlay: $("confirmOverlay"),
  confirmYes: $("confirmYes"),
  confirmNo: $("confirmNo"),
  confirmMessage: $("confirmMessage")
};

const state = {
  exceptions: [],
  history: [],
  autoCleanTabClose: false,
  autoCleanStartup: false,
  notifyEnabled: true,
  autoSchedule: "off",
  autoOptions: { cache: true, cookies: false, history: true, temp: true, closeTabs: false },
  autoCleanRange: "all",
  update: {
    currentVersion: chrome.runtime.getManifest().version,
    release: null,
    checkedAt: 0,
    lastError: null,
    dismissedVersion: ""
  },
  updateBusy: false
};

const OPTION_LABELS = {
  cache: "cardCache",
  cookies: "cardCookies",
  history: "cardHistory",
  temp: "cardTemp",
  closeTabs: "tabOptInactive"
};

const SOURCE_LABELS = {
  manual: "historySourceManual",
  tabClose: "historySourceTabClose",
  startup: "historySourceStartup",
  schedule: "historySourceSchedule",
  site: "historySourceSite"
};

// ── Utilitaires ───────────────────────────────────────────
function formatHistoryDate(timestamp) {
  return new Intl.DateTimeFormat(I18N.locale, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(timestamp));
}

function formatUpdateDate(timestamp) {
  return new Intl.DateTimeFormat(I18N.locale, {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(timestamp));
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

function showFieldError(el, message) {
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("hidden", !message);
}

function openTab(url) {
  chrome.tabs.create({ url });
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

// ── Rendu : exceptions ────────────────────────────────────
function renderExceptions() {
  dom.exceptionsList.replaceChildren();
  const exceptions = state.exceptions || [];

  for (const domain of exceptions) {
    const item = document.createElement("li");
    item.className = "exception-item";

    const label = document.createElement("span");
    label.className = "exception-domain";
    label.textContent = domain;
    label.title = domain;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "exception-remove";
    const aria = t("exceptionRemoveAria", { domain });
    remove.setAttribute("aria-label", aria);
    remove.title = aria;
    remove.innerHTML =
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
      '<path d="M6 6l12 12M18 6 6 18"/></svg>';
    remove.addEventListener("click", () => removeException(domain, remove));

    item.append(label, remove);
    dom.exceptionsList.appendChild(item);
  }

  const isEmpty = exceptions.length === 0;
  dom.exceptionsEmpty.classList.toggle("hidden", !isEmpty);
  dom.exceptionsList.classList.toggle("hidden", isEmpty);
}

// ── Rendu : nettoyage automatique ─────────────────────────
function renderAuto() {
  dom.autoTabClose.checked = Boolean(state.autoCleanTabClose);
  dom.autoStartup.checked = Boolean(state.autoCleanStartup);
  dom.autoNotify.checked = Boolean(state.notifyEnabled);
  dom.autoSchedule.value = state.autoSchedule;
  dom.autoPeriod.value = state.autoCleanRange;
  for (const [key, input] of Object.entries(dom.autoOpts)) {
    input.checked = Boolean(state.autoOptions?.[key]);
  }
}

// ── Rendu : historique ────────────────────────────────────
function renderHistory() {
  dom.historyList.replaceChildren();
  const history = state.history || [];

  for (const entry of history) {
    const item = document.createElement("li");
    item.className = "history-item";

    const top = document.createElement("div");
    top.className = "history-top";

    const badges = document.createElement("div");
    badges.className = "history-badges";

    const source = document.createElement("span");
    source.className = "history-source";
    source.dataset.source = entry.source || "manual";
    source.textContent = t(SOURCE_LABELS[entry.source]);
    badges.appendChild(source);

    if (entry.partial) {
      const partial = document.createElement("span");
      partial.className = "partial-chip";
      partial.textContent = t("historyPartialTag");
      badges.appendChild(partial);
    }

    const date = document.createElement("time");
    date.className = "history-date";
    date.dateTime = new Date(entry.at).toISOString();
    date.textContent = formatHistoryDate(entry.at);

    top.append(badges, date);

    const bottom = document.createElement("div");
    bottom.className = "history-bottom";

    const options = document.createElement("div");
    options.className = "history-options";

    if (entry.domain) {
      const domain = document.createElement("span");
      domain.className = "domain-chip";
      domain.textContent = entry.domain;
      options.appendChild(domain);
    }

    for (const key of Object.keys(OPTION_LABELS)) {
      if (!entry.options[key]) continue;
      const chip = document.createElement("span");
      chip.className = "option-chip";
      chip.textContent = t(OPTION_LABELS[key]);
      options.appendChild(chip);
    }

    const freed = document.createElement("span");
    freed.className = "history-freed";
    freed.textContent = t("hintFreed", { size: formatSize(entry.bytes) });

    bottom.append(options, freed);
    item.append(top, bottom);
    dom.historyList.appendChild(item);
  }

  const isEmpty = history.length === 0;
  dom.historyEmpty.classList.toggle("hidden", !isEmpty);
  dom.historyList.classList.toggle("hidden", isEmpty);
}

// ── Rendu : mises à jour ──────────────────────────────────
function renderUpdate() {
  const update = state.update;
  if (!update) return;

  const release = update.release;
  const currentVersion = update.currentVersion || chrome.runtime.getManifest().version;
  dom.updateCurrent.textContent = `v${currentVersion}`;

  let statusKey = "updateStatusUnknown";
  let kind = "";
  if (release) {
    statusKey = "updateStatusAvailable";
    kind = "available";
  } else if (state.updateBusy) {
    statusKey = "updateChecking";
  } else if (update.lastError) {
    statusKey = "updateCheckFailed";
    kind = "error";
  } else if (update.checkedAt) {
    statusKey = "updateStatusLatest";
    kind = "ok";
  }

  dom.updateStatus.textContent = release
    ? t(statusKey, { version: release.version })
    : t(statusKey);
  dom.updateStatus.dataset.kind = kind;

  dom.updateChecked.textContent = update.checkedAt
    ? t("updateCheckedLabel", { date: formatUpdateDate(update.checkedAt) })
    : t("updateNeverChecked");

  const hasRelease = Boolean(release);
  const dismissed = Boolean(release && release.version === update.dismissedVersion);
  dom.updateActions.classList.toggle("hidden", !hasRelease || dismissed);
  if (hasRelease && !dismissed) {
    dom.updateDownload.textContent = t("updateDownloadBtn", { version: release.version });
    dom.updateDownload.disabled = state.updateBusy;
    dom.updateLater.disabled = state.updateBusy;
  }

  dom.updateCheck.disabled = state.updateBusy;
  dom.updateCheck.textContent = state.updateBusy ? t("updateChecking") : t("updateCheckBtn");
}

async function runUpdateAction(action, data) {
  if (state.updateBusy) return;
  state.updateBusy = true;
  renderUpdate();
  try {
    state.update = await sendToBackground(action, data);
  } catch (error) {
    const previous = state.update || {};
    state.update = {
      currentVersion: previous.currentVersion || chrome.runtime.getManifest().version,
      release: previous.release || null,
      checkedAt: previous.checkedAt || 0,
      dismissedVersion: previous.dismissedVersion || "",
      lastError: error?.message || "error"
    };
  } finally {
    state.updateBusy = false;
    renderUpdate();
  }
}

function refreshUpdate(force = false) {
  return runUpdateAction("checkUpdate", { force });
}

// ── Actions : exceptions ──────────────────────────────────
function errorKey(error) {
  const message = String(error?.message || "");
  if (message === "invalid") return "exceptionInvalid";
  if (message === "duplicate") return "exceptionDuplicate";
  return "dashboardError";
}

async function onAddException(event) {
  event.preventDefault();
  const value = dom.exceptionInput.value.trim();
  showFieldError(dom.exceptionError, "");

  if (!value) {
    showFieldError(dom.exceptionError, t("exceptionInvalid"));
    dom.exceptionInput.focus();
    return;
  }

  dom.exceptionAdd.disabled = true;
  try {
    const response = await sendToBackground("addException", { domain: value });
    state.exceptions = Array.isArray(response.exceptions) ? response.exceptions : state.exceptions;
    dom.exceptionInput.value = "";
    renderExceptions();
    dom.exceptionInput.focus();
  } catch (error) {
    showFieldError(dom.exceptionError, t(errorKey(error)));
  } finally {
    dom.exceptionAdd.disabled = false;
  }
}

async function removeException(domain, button) {
  if (button) button.disabled = true;
  showFieldError(dom.exceptionError, "");
  try {
    const response = await sendToBackground("removeException", { domain });
    state.exceptions = Array.isArray(response.exceptions) ? response.exceptions : [];
    renderExceptions();
  } catch (error) {
    showFieldError(dom.exceptionError, t("dashboardError"));
    if (button) button.disabled = false;
  }
}

// ── Actions : nettoyage automatique ───────────────────────
async function saveAutoSetting(key, value) {
  showFieldError(dom.autoError, "");
  try {
    await sendToBackground("setAutoSetting", { key, value });
    return true;
  } catch (error) {
    showFieldError(dom.autoError, t("dashboardError"));
    return false;
  }
}

async function onToggleAuto(key, input) {
  const value = Boolean(input.checked);
  const previous = state[key];
  state[key] = value;
  if (!(await saveAutoSetting(key, value))) {
    state[key] = previous;
    input.checked = previous;
  }
}

async function onSelectAuto(key, select) {
  const previous = state[key];
  const value = select.value;
  state[key] = value;
  if (!(await saveAutoSetting(key, value))) {
    state[key] = previous;
    select.value = previous;
  }
}

async function onAutoOptionChange(key, input) {
  const previous = state.autoOptions;
  const value = Boolean(input.checked);
  const next = { ...(previous || {}), [key]: value };
  state.autoOptions = next;
  if (!(await saveAutoSetting("autoCleanOptions", next))) {
    state.autoOptions = previous;
    input.checked = Boolean(previous?.[key]);
  }
}

// ── Actions : réinitialisation ────────────────────────────
async function onResetStats() {
  dom.resetStatsBtn.disabled = true;
  showFieldError(dom.historyError, "");

  try {
    const confirmed = await showConfirm(t("confirmResetStats"));
    if (!confirmed) return;
    await sendToBackground("resetStats");
    state.history = [];
    renderHistory();
  } catch (error) {
    showFieldError(dom.historyError, t("dashboardError"));
  } finally {
    dom.resetStatsBtn.disabled = false;
  }
}

// ── Chargement ────────────────────────────────────────────
async function loadState() {
  try {
    const data = await sendToBackground("getDashboardState");
    state.exceptions = Array.isArray(data.exceptions) ? data.exceptions : [];
    state.history = Array.isArray(data.history) ? data.history : [];
    state.autoCleanTabClose = Boolean(data.autoCleanTabClose);
    state.autoCleanStartup = Boolean(data.autoCleanStartup);
    state.notifyEnabled = data.notifyEnabled !== false;
    state.autoSchedule = data.autoSchedule || "off";
    if (data.autoOptions && typeof data.autoOptions === "object") {
      state.autoOptions = data.autoOptions;
    }
    state.autoCleanRange = data.autoCleanRange || "all";
  } catch (error) {
    console.error("Dashboard state error:", error);
  }
  renderExceptions();
  renderAuto();
  renderHistory();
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

  const stored = await chrome.storage.local.get(["darkTheme", "luminaLang"]);
  applyTheme(Boolean(stored.darkTheme));
  dom.langSelect.value = typeof stored.luminaLang === "string" ? stored.luminaLang : "";

  dom.langSelect.addEventListener("change", async () => {
    const value = dom.langSelect.value;
    await chrome.storage.local.set({ luminaLang: value });
    location.reload();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.darkTheme) {
      applyTheme(Boolean(changes.darkTheme.newValue));
    }
  });

  dom.themeBtn.addEventListener("click", () => {
    const dark = !document.body.classList.contains("dark");
    applyTheme(dark);
    chrome.storage.local.set({ darkTheme: dark });
  });

  dom.exceptionForm.addEventListener("submit", onAddException);
  dom.exceptionInput.addEventListener("input", () => {
    showFieldError(dom.exceptionError, "");
  });

  dom.autoTabClose.addEventListener("change", () => {
    onToggleAuto("autoCleanTabClose", dom.autoTabClose);
  });
  dom.autoStartup.addEventListener("change", () => {
    onToggleAuto("autoCleanStartup", dom.autoStartup);
  });
  dom.autoNotify.addEventListener("change", () => {
    onToggleAuto("notifyEnabled", dom.autoNotify);
  });
  dom.autoSchedule.addEventListener("change", () => {
    onSelectAuto("autoSchedule", dom.autoSchedule);
  });
  dom.autoPeriod.addEventListener("change", () => {
    onSelectAuto("autoCleanRange", dom.autoPeriod);
  });
  for (const [key, input] of Object.entries(dom.autoOpts)) {
    input.addEventListener("change", () => onAutoOptionChange(key, input));
  }

  dom.resetStatsBtn.addEventListener("click", onResetStats);

  dom.updateCheck.addEventListener("click", () => {
    refreshUpdate(true);
  });
  dom.updateLater.addEventListener("click", () => {
    runUpdateAction("dismissUpdate");
  });
  dom.updateDownload.addEventListener("click", () => {
    openTab(state.update?.release?.page || RELEASES_URL);
  });
  dom.updateGithub.addEventListener("click", () => {
    openTab(RELEASES_URL);
  });

  await loadState();
  refreshUpdate();
});
