/*
Lumina — Service Worker
- Statistiques : cookies mesurés, cache et historique estimés.
- Nettoyage partiel robuste.
- Période de nettoyage (since) respectée.
- Suppression ciblée d'un site sans toucher aux autres.
- Exceptions de sites (cookies, cache et historique conservés).
- Historique local des nettoyages (date, options, espace libéré estimé).
- Nettoyage automatique : fermeture d'onglet (dernier onglet du site), démarrage et planification.
- Notifications après nettoyage automatique.
*/

"use strict";

importScripts("i18n.js");
const I18N = globalThis.LuminaI18n;
I18N.load();

// ── Constantes ───────────────────────────────────────────
// Chrome n'expose pas la taille du cache HTTP ni de la base d'historique.
// Ces valeurs servent uniquement aux éléments marqués « estimé ».
const BYTES_PER_HISTORY_ENTRY = 12 * 1024;      // ~12 Ko par entrée
const BYTES_PER_CACHE_VISIT = 350 * 1024;       // ~350 Ko par page visitée
const CACHE_VISIT_CAP = 60;                     // plafond par site
const MAX_SITES = 8;
const HISTORY_LIMIT = 30;
const TAB_MAP_KEY = "luminaTabDomains";
const SCHEDULE_ALARM = "luminaScheduledClean";
const AUTO_RANGES = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  all: 0
};
const AUTO_SCHEDULES = {
  daily: 24 * 60,
  weekly: 7 * 24 * 60
};
const DEFAULT_AUTO_OPTIONS = {
  cache: true,
  cookies: false,
  history: true,
  temp: true,
  closeTabs: false
};
const DEFAULT_AUTO_RANGE = "all";

const ORIGIN_TYPES = {
  unprotectedWeb: true,
  protectedWeb: true,
  extension: true
};

// ── Mises à jour (GitHub Releases) ───────────────────────
const GITHUB_REPO = "coatimundiapps/Lumina-for-web";
const UPDATE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const UPDATE_RELEASES_LATEST = `https://github.com/${GITHUB_REPO}/releases/latest`;
const RELEASE_TAG_PREFIX = `https://github.com/${GITHUB_REPO}/releases/tag/v`;
const UPDATE_CHECK_INTERVAL = 24 * 60 * 60 * 1000;

// ── Stockage ─────────────────────────────────────────────
function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        resolve({});
        return;
      }
      resolve(result || {});
    });
  });
}

function storageSet(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, () => resolve(true));
  });
}

function sessionGet(key) {
  return new Promise((resolve) => {
    try {
      chrome.storage.session.get(key, (result) => {
        if (chrome.runtime.lastError) {
          resolve({});
          return;
        }
        resolve(result || {});
      });
    } catch {
      resolve({});
    }
  });
}

function sessionSet(values) {
  return new Promise((resolve) => {
    try {
      chrome.storage.session.set(values, () => resolve(true));
    } catch {
      resolve(false);
    }
  });
}

// ── Installation & migration ─────────────────────────────
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.storage.local.set({ lastCleaned: null, luminaHistory: [] });
  }
});

// ── Domaine & exceptions ─────────────────────────────────
function normalizeDomain(hostname) {
  return String(hostname || "").toLowerCase().replace(/^\.+/, "").replace(/^www\./, "");
}

function domainMatches(hostname, domain) {
  const d = normalizeDomain(hostname);
  return d === domain || d.endsWith(`.${domain}`);
}

function normalizeSiteInput(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";

  const candidate = /^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";

  const host = normalizeDomain(url.hostname).replace(/\.+$/, "");
  if (!host || host.length > 253) return "";
  if (host === "localhost") return host;

  const labels = host.split(".");
  if (labels.length < 2) return "";
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) return "";
  }
  return host;
}

function isExceptedDomain(hostname, exceptions) {
  if (!Array.isArray(exceptions) || exceptions.length === 0) return false;
  return exceptions.some((domain) => domainMatches(hostname, domain));
}

async function getExceptions() {
  const stored = await storageGet(["luminaExceptions"]);
  const list = Array.isArray(stored.luminaExceptions) ? stored.luminaExceptions : [];
  const clean = [];
  for (const item of list) {
    const domain = normalizeSiteInput(item);
    if (domain && !clean.includes(domain)) clean.push(domain);
  }
  return clean;
}

async function addException(value) {
  const domain = normalizeSiteInput(value);
  if (!domain) throw new Error("invalid");

  const exceptions = await getExceptions();
  if (exceptions.includes(domain)) throw new Error("duplicate");

  const next = [...exceptions, domain].sort();
  await storageSet({ luminaExceptions: next });
  return { success: true, exceptions: next };
}

async function removeException(value) {
  const domain = normalizeSiteInput(value);
  const exceptions = await getExceptions();
  const next = exceptions.filter((item) => item !== domain);
  await storageSet({ luminaExceptions: next });
  return { success: true, exceptions: next };
}

// ── Historique local des nettoyages ──────────────────────
let historyWriteQueue = Promise.resolve();

function sanitizeOptions(options) {
  return {
    cache: Boolean(options?.cache),
    cookies: Boolean(options?.cookies),
    history: Boolean(options?.history),
    temp: Boolean(options?.temp),
    closeTabs: Boolean(options?.closeTabs)
  };
}

function sanitizeAutoRange(value) {
  return Object.prototype.hasOwnProperty.call(AUTO_RANGES, value) ? value : DEFAULT_AUTO_RANGE;
}

function sanitizeSchedule(value) {
  return value === "daily" || value === "weekly" ? value : "off";
}

function rangeSince(range) {
  const ms = AUTO_RANGES[sanitizeAutoRange(range)];
  return ms > 0 ? Date.now() - ms : 0;
}

function hasCleanupOption(opts) {
  return Boolean(opts.cache || opts.cookies || opts.history || opts.temp || opts.closeTabs);
}

function cleanHistoryEntry(entry) {
  if (!entry || typeof entry !== "object" || !Number.isFinite(entry.at)) return null;
  const source = ["manual", "tabClose", "startup", "schedule", "site"].includes(entry.source)
    ? entry.source
    : "manual";
  const options = sanitizeOptions(entry.options);
  const bytes = Math.max(0, Math.round(Number(entry.bytes) || 0));
  const clean = { at: entry.at, source, options, bytes };
  if (entry.partial) clean.partial = true;
  if (typeof entry.domain === "string" && entry.domain) {
    clean.domain = normalizeDomain(entry.domain);
  }
  return clean;
}

function sanitizeHistory(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map(cleanHistoryEntry)
    .filter(Boolean)
    .sort((a, b) => b.at - a.at)
    .slice(0, HISTORY_LIMIT);
}

function addHistoryEntry(entry) {
  const clean = cleanHistoryEntry(entry);
  if (!clean) return Promise.resolve(null);

  const write = historyWriteQueue.then(async () => {
    const stored = await storageGet(["luminaHistory"]);
    const list = sanitizeHistory(stored.luminaHistory);
    list.unshift(clean);
    await storageSet({ luminaHistory: list.slice(0, HISTORY_LIMIT) });
    return clean;
  });

  historyWriteQueue = write.catch(() => {});
  return write;
}

// ── Helpers cookies ──────────────────────────────────────
function cookieUrl(cookie) {
  const domain = String(cookie.domain || "").replace(/^\./, "");
  const protocol = cookie.secure ? "https://" : "http://";
  const path = cookie.path || "/";
  return `${protocol}${domain}${path}`;
}

function cookieSize(cookie) {
  return (
    (cookie.name || "").length +
    (cookie.value || "").length +
    (cookie.domain || "").length +
    (cookie.path || "").length +
    16
  );
}

function getAllCookies() {
  return new Promise((resolve) => {
    try {
      chrome.cookies.getAll({}, (cookies) => {
        if (chrome.runtime.lastError) {
          console.warn("getAllCookies:", chrome.runtime.lastError.message);
          resolve([]);
          return;
        }
        resolve(cookies || []);
      });
    } catch {
      resolve([]);
    }
  });
}

function removeCookie(cookie) {
  return new Promise((resolve, reject) => {
    const details = {
      url: cookieUrl(cookie),
      name: cookie.name,
      storeId: cookie.storeId
    };
    if (cookie.partitionKey && cookie.partitionKey.topLevelSite) {
      details.partitionKey = { topLevelSite: cookie.partitionKey.topLevelSite };
    }
    chrome.cookies.remove(details, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

// ── Helpers browsingData & historique ────────────────────
function removeBrowsingData(dataTypes, since = 0, origins = null, excludeOrigins = null) {
  return new Promise((resolve, reject) => {
    const options = { since, originTypes: ORIGIN_TYPES };
    if (origins) options.origins = origins;
    if (excludeOrigins && excludeOrigins.length > 0) options.excludeOrigins = excludeOrigins;

    chrome.browsingData.remove(options, dataTypes, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(true);
      }
    });
  });
}

function deleteAllHistory() {
  return new Promise((resolve, reject) => {
    chrome.history.deleteAll(() => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(true);
      }
    });
  });
}

function deleteHistoryUrl(url) {
  return new Promise((resolve, reject) => {
    chrome.history.deleteUrl({ url }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(true);
      }
    });
  });
}

function searchHistory(startTime, maxResults) {
  return new Promise((resolve) => {
    try {
      chrome.history.search(
        { text: "", startTime, maxResults },
        (items) => {
          if (chrome.runtime.lastError) {
            console.warn("searchHistory:", chrome.runtime.lastError.message);
            resolve([]);
            return;
          }
          resolve(items || []);
        }
      );
    } catch {
      resolve([]);
    }
  });
}

function queryTabs() {
  return new Promise((resolve) => {
    try {
      chrome.tabs.query({}, (tabs) => {
        if (chrome.runtime.lastError) {
          resolve([]);
          return;
        }
        resolve(tabs || []);
      });
    } catch {
      resolve([]);
    }
  });
}

function notifyProgress(step, done, state = "done") {
  try {
    const p = chrome.runtime.sendMessage({
      action: "progress",
      step,
      done,
      state
    });
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // Popup fermé ou absent : on ignore
  }
}

async function touchLastCleaned() {
  await storageSet({ lastCleaned: Date.now() });
}

async function exceptionOrigins(exceptions) {
  const origins = new Set();

  function addHost(hostname) {
    const domain = normalizeDomain(hostname);
    if (!domain) return;
    for (const scheme of ["https", "http"]) {
      origins.add(`${scheme}://${domain}`);
      origins.add(`${scheme}://www.${domain}`);
    }
  }

  for (const domain of exceptions) addHost(domain);

  // Ajoute aussi les sous-domaines observés (cookies, historique, onglets ouverts).
  try {
    const [cookies, historyItems, tabs] = await Promise.all([
      getAllCookies(),
      searchHistory(0, 10000),
      queryTabs()
    ]);
    for (const cookie of cookies) {
      const domain = normalizeDomain(cookie.domain);
      if (isExceptedDomain(domain, exceptions)) addHost(domain);
    }
    for (const item of historyItems) {
      try {
        const host = new URL(item.url).hostname;
        if (isExceptedDomain(host, exceptions)) addHost(host);
      } catch {
        // URL non analysable : ignorée
      }
    }
    for (const tab of tabs) {
      const domain = tabDomain(tab.url);
      if (domain && isExceptedDomain(domain, exceptions)) addHost(domain);
    }
  } catch (error) {
    console.warn("exceptionOrigins:", error?.message || error);
  }

  return [...origins];
}

// ── Statistiques et estimations ──────────────────────────
async function buildStats(exceptions = null) {
  const excludedDomains = exceptions || await getExceptions();
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const [cookies, historyItems] = await Promise.all([
    getAllCookies(),
    searchHistory(thirtyDaysAgo, 10000)
  ]);

  // Cookies : taille réellement mesurée (nom + valeur + métadonnées)
  let cookieBytes = 0;
  const siteMap = new Map();

  function getSite(domain) {
    if (!siteMap.has(domain)) {
      siteMap.set(domain, {
        domain,
        cookieBytes: 0,
        cookieCount: 0,
        entries: 0
      });
    }
    return siteMap.get(domain);
  }

  for (const cookie of cookies) {
    const size = cookieSize(cookie);
    cookieBytes += size;

    const domain = normalizeDomain(cookie.domain);
    if (!domain) continue;

    const site = getSite(domain);
    site.cookieBytes += size;
    site.cookieCount += 1;
  }

  // Historique : compté, taille estimée (1 entrée = 1 unité pour le total et pour chaque site)
  // Seules les pages web (http/https) comptent comme sites.
  let historyBytes = 0;
  for (const item of historyItems) {
    historyBytes += BYTES_PER_HISTORY_ENTRY;

    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") continue;

    const domain = normalizeDomain(url.hostname);
    if (!domain) continue;

    const site = getSite(domain);
    site.entries += 1;
  }

  // Cache : toujours estimé (Chrome n'expose pas sa taille)
  let cacheBytes = 0;
  const excluded = { cache: 0, cookies: 0, history: 0, total: 0 };
  const sites = [];

  for (const site of siteMap.values()) {
    const cacheEstimate = Math.min(site.entries, CACHE_VISIT_CAP) * BYTES_PER_CACHE_VISIT;
    const historyEstimate = site.entries * BYTES_PER_HISTORY_ENTRY;

    cacheBytes += cacheEstimate;

    if (isExceptedDomain(site.domain, excludedDomains)) {
      excluded.cache += cacheEstimate;
      excluded.cookies += site.cookieBytes;
      excluded.history += historyEstimate;
    }

    const bytes = cacheEstimate + site.cookieBytes + historyEstimate;
    if (bytes <= 0) continue;

    sites.push({
      domain: site.domain,
      bytes,
      cookieBytes: site.cookieBytes,
      cookieCount: site.cookieCount
    });
  }

  sites.sort((a, b) => b.bytes - a.bytes);
  excluded.total = excluded.cache + excluded.cookies + excluded.history;

  // Fichiers temporaires / formulaires : taille non exposée par Chrome
  return {
    cookieCount: cookies.length,
    historyCount: historyItems.length,
    bytes: {
      cache: cacheBytes,
      cookies: cookieBytes,
      history: historyBytes,
      temp: 0,
      total: cacheBytes + cookieBytes + historyBytes
    },
    sources: {
      cache: "estimated",
      cookies: "measured",
      history: "estimated",
      temp: "estimated"
    },
    excluded,
    sites: sites.slice(0, MAX_SITES)
  };
}

function estimateSelectedBytes(stats, options) {
  const bytes = stats?.bytes || {};
  const excluded = stats?.excluded || {};
  let total = 0;
  for (const key of ["cache", "cookies", "history", "temp"]) {
    if (!options?.[key]) continue;
    total += Math.max(0, (bytes[key] || 0) - (excluded[key] || 0));
  }
  return total;
}

// ── Nettoyage : étapes ───────────────────────────────────
async function clearCache(since, exceptions = []) {
  const excludeOrigins = exceptions.length > 0 ? await exceptionOrigins(exceptions) : null;
  return removeBrowsingData({ cache: true }, since, null, excludeOrigins);
}

async function clearCookies(since, exceptions = []) {
  // Sans exception : chemin rapide via browsingData (respecte « since »).
  if (exceptions.length === 0) {
    const before = (await getAllCookies()).length;
    await removeBrowsingData({ cookies: true }, since);
    const after = (await getAllCookies()).length;
    return Math.max(0, before - after);
  }

  // Avec exceptions : suppression cookie par cookie, pour garder aussi les sous-domaines.
  const cookies = await getAllCookies();
  const toRemove = cookies.filter(
    (cookie) => !isExceptedDomain(cookie.domain, exceptions)
  );
  if (toRemove.length === 0) return 0;

  const results = await Promise.allSettled(toRemove.map(removeCookie));
  return results.filter((result) => result.status === "fulfilled").length;
}

async function deleteHistoryUrls(urls) {
  let removed = 0;
  const batchSize = 80;
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    const results = await Promise.allSettled(batch.map((url) => deleteHistoryUrl(url)));
    removed += results.filter((result) => result.status === "fulfilled").length;
  }
  return removed;
}

async function clearHistory(since, exceptions = []) {
  // Avec exceptions : suppression URL par URL, pour garder l'historique des sites exceptés.
  if (exceptions.length > 0) {
    const items = await searchHistory(since || 0, 100000);
    const urls = items
      .map((item) => item.url)
      .filter((url) => {
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
          return !isExceptedDomain(parsed.hostname, exceptions);
        } catch {
          return true;
        }
      });

    const removed = await deleteHistoryUrls(urls);
    try {
      await removeBrowsingData({ downloads: true }, since);
    } catch (error) {
      console.warn("browsingData.remove downloads:", error.message);
    }
    return removed;
  }

  const startTime = since || 0;
  const before = (await searchHistory(startTime, 10000)).length;

  let browsingDataError = null;

  try {
    await removeBrowsingData({ history: true, downloads: true }, since);
  } catch (error) {
    browsingDataError = error;
    console.warn("browsingData.remove history:", error.message);
  }

  // Fallback uniquement si on nettoie tout l'historique
  if (!since) {
    try {
      await deleteAllHistory();
    } catch (error) {
      console.warn("history.deleteAll:", error.message);
      if (browsingDataError) throw browsingDataError;
    }
  } else if (browsingDataError) {
    throw browsingDataError;
  }

  const after = (await searchHistory(startTime, 10000)).length;
  return Math.max(0, before - after);
}

function clearFormData(since) {
  return new Promise((resolve, reject) => {
    chrome.browsingData.removeFormData({ since }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(true);
      }
    });
  });
}

// ── Onglets ──────────────────────────────────────────────
const closingTabIds = new Set();

function tabDomain(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return normalizeDomain(parsed.hostname) || null;
  } catch {
    return null;
  }
}

function siteKey(domain) {
  const parts = String(domain || "").split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

async function closableTabs(since, exceptions) {
  const tabs = await queryTabs();
  return tabs.filter((tab) => {
    if (tab.active || tab.pinned || tab.audible) return false;
    if (since > 0) {
      if (typeof tab.lastAccessed !== "number" || tab.lastAccessed > since) return false;
    }
    const domain = tabDomain(tab.url);
    return !(domain && isExceptedDomain(domain, exceptions));
  });
}

async function closeTabsSafely(since, exceptions = []) {
  const tabs = await closableTabs(since, exceptions);
  const toClose = tabs
    .map((tab) => tab.id)
    .filter((id) => id !== undefined && id !== null);

  if (toClose.length === 0) return 0;

  for (const id of toClose) closingTabIds.add(id);

  const results = await Promise.allSettled(
    toClose.map(
      (tabId) =>
        new Promise((resolve, reject) => {
          chrome.tabs.remove(tabId, () => {
            if (chrome.runtime.lastError) {
              closingTabIds.delete(tabId);
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(true);
            }
          });
        })
    )
  );

  return results.filter((result) => result.status === "fulfilled").length;
}

// Suivi des domaines des onglets ouverts (stockage de session, pour le nettoyage à la fermeture).
let tabMapPromise = null;
let tabMapQueue = Promise.resolve();

function initTabMap() {
  if (!tabMapPromise) {
    tabMapPromise = (async () => {
      const stored = await sessionGet(TAB_MAP_KEY);
      const map = stored && typeof stored[TAB_MAP_KEY] === "object" && stored[TAB_MAP_KEY]
        ? { ...stored[TAB_MAP_KEY] }
        : {};
      const tabs = await queryTabs();
      const openIds = new Set();

      for (const tab of tabs) {
        if (tab.id === undefined || tab.id === null) continue;
        openIds.add(String(tab.id));
        const domain = tabDomain(tab.url);
        if (domain) map[tab.id] = domain;
        else delete map[tab.id];
      }
      for (const key of Object.keys(map)) {
        if (!openIds.has(key)) delete map[key];
      }

      await sessionSet({ [TAB_MAP_KEY]: map });
      return map;
    })().catch((error) => {
      console.warn("initTabMap:", error?.message || error);
      tabMapPromise = null;
      return {};
    });
  }
  return tabMapPromise;
}

function queueTabMap(mutate) {
  tabMapQueue = tabMapQueue
    .then(async () => {
      const map = await initTabMap();
      mutate(map);
      await sessionSet({ [TAB_MAP_KEY]: map });
    })
    .catch((error) => {
      console.warn("tabMap:", error?.message || error);
    });
  return tabMapQueue;
}

// ── Suppression ciblée d'un site ─────────────────────────
async function clearSiteData(domain) {
  const cleanDomain = normalizeDomain(domain);
  if (!cleanDomain) {
    throw new Error("Site invalide");
  }

  // 1) Cookies du site uniquement
  const cookies = (await getAllCookies()).filter((cookie) =>
    domainMatches(cookie.domain, cleanDomain)
  );
  const cookieBytes = cookies.reduce((total, cookie) => total + cookieSize(cookie), 0);

  const removedCookies = await Promise.allSettled(cookies.map(removeCookie));

  // 2) Cache du site uniquement (browsingData avec origins)
  const origins = [
    `https://${cleanDomain}`,
    `http://${cleanDomain}`,
    `https://www.${cleanDomain}`,
    `http://www.${cleanDomain}`
  ];

  for (const origin of origins) {
    try {
      await removeBrowsingData({ cache: true }, 0, [origin]);
    } catch (error) {
      console.warn(`clearSiteData cache ${origin}:`, error.message);
    }
  }

  // 3) Historique du site uniquement, via history.deleteUrl
  //    (browsingData + origins ne cible pas l'historique : ne jamais l'utiliser ici)
  const historyItems = await searchHistory(0, 100000);
  const siteUrls = historyItems
    .map((item) => item.url)
    .filter((url) => {
      try {
        return domainMatches(new URL(url).hostname, cleanDomain);
      } catch {
        return false;
      }
    });

  const removedHistory = await Promise.allSettled(
    siteUrls.map((url) => deleteHistoryUrl(url))
  );

  // Estimation de l'espace libéré (mêmes règles que les statistiques)
  const cacheEstimate = Math.min(siteUrls.length, CACHE_VISIT_CAP) * BYTES_PER_CACHE_VISIT;
  const historyEstimate = siteUrls.length * BYTES_PER_HISTORY_ENTRY;
  const bytes = cookieBytes + cacheEstimate + historyEstimate;

  return {
    cookies: removedCookies.filter((r) => r.status === "fulfilled").length,
    history: removedHistory.filter((r) => r.status === "fulfilled").length,
    bytes
  };
}

async function performSiteCleanup(domain, source) {
  const cleanDomain = normalizeDomain(domain);
  if (!cleanDomain) return null;

  const exceptions = await getExceptions();
  if (isExceptedDomain(cleanDomain, exceptions)) return null;

  const summary = await clearSiteData(cleanDomain);
  await touchLastCleaned();
  await addHistoryEntry({
    at: Date.now(),
    source,
    domain: cleanDomain,
    options: { cache: true, cookies: true, history: true },
    bytes: summary.bytes
  });
  return summary;
}

// ── Exécution séquentielle robuste ───────────────────────
function buildSteps(opts, since, exceptions) {
  const steps = [];
  if (opts.cache) steps.push({ key: "cache", fn: () => clearCache(since, exceptions) });
  if (opts.cookies) steps.push({ key: "cookies", fn: () => clearCookies(since, exceptions) });
  if (opts.history) steps.push({ key: "history", fn: () => clearHistory(since, exceptions) });
  if (opts.temp) steps.push({ key: "temp", fn: () => clearFormData(since) });
  if (opts.closeTabs) steps.push({ key: "closeTabs", fn: () => closeTabsSafely(since, exceptions) });
  return steps;
}

async function executeSteps(steps) {
  const summary = {};
  let failures = 0;
  let successes = 0;

  for (const step of steps) {
    notifyProgress(step.key, false, "active");

    try {
      const result = await step.fn();
      summary[step.key] = result;
      successes += 1;
      notifyProgress(step.key, true, "done");
    } catch (error) {
      summary[step.key] = { error: error?.message || "Erreur inconnue" };
      failures += 1;
      notifyProgress(step.key, true, "error");
    }
  }

  if (successes > 0) {
    await touchLastCleaned();
  }

  return {
    success: failures === 0,
    partial: failures > 0 && successes > 0,
    summary,
    successes,
    failures
  };
}

async function runCleanup(options, meta = {}) {
  const since = Number.isFinite(meta.since) && meta.since > 0 ? meta.since : 0;
  const source = meta.source || "manual";
  const opts = sanitizeOptions(options);
  const exceptions = await getExceptions();
  const steps = buildSteps(opts, since, exceptions);

  if (steps.length === 0) {
    throw new Error("Aucune option sélectionnée");
  }

  let bytes = 0;
  if (opts.cache || opts.cookies || opts.history || opts.temp) {
    const stats = await buildStats(exceptions);
    bytes = estimateSelectedBytes(stats, opts);
  }

  const result = await executeSteps(steps);

  if (result.successes > 0) {
    await addHistoryEntry({
      at: Date.now(),
      source,
      options: opts,
      bytes,
      partial: result.partial
    });
  }

  return result;
}

// ── Nettoyage automatique ────────────────────────────────
async function handleTabRemoved(tabId) {
  // Onglets fermés par « Fermer les onglets inactifs » : pas de nettoyage automatique.
  if (closingTabIds.delete(tabId)) {
    await queueTabMap((map) => {
      delete map[tabId];
    });
    return;
  }

  let domain = null;
  let anotherTabOpen = false;

  await queueTabMap((map) => {
    domain = map[tabId] || null;
    delete map[tabId];
    if (domain) {
      const key = siteKey(domain);
      anotherTabOpen = Object.values(map).some((other) => siteKey(other) === key);
    }
  });

  if (!domain || anotherTabOpen) return;

  const stored = await storageGet(["autoCleanTabClose"]);
  if (!stored.autoCleanTabClose) return;

  try {
    const summary = await performSiteCleanup(domain, "tabClose");
    if (summary) await notifyCleanupResult({ success: true });
  } catch (error) {
    console.warn("handleTabRemoved cleanup:", error?.message || error);
    await notifyCleanupResult({ success: false });
  }
}

chrome.tabs.onCreated.addListener((tab) => {
  if (!tab || tab.id === undefined || tab.id === null) return;
  const domain = tabDomain(tab.url || tab.pendingUrl);
  if (!domain) return;
  queueTabMap((map) => {
    map[tab.id] = domain;
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo || !changeInfo.url) return;
  const domain = tabDomain(changeInfo.url || tab?.url);
  queueTabMap((map) => {
    if (domain) map[tabId] = domain;
    else delete map[tabId];
  });
});

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  queueTabMap((map) => {
    if (map[removedTabId]) map[addedTabId] = map[removedTabId];
    delete map[removedTabId];
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  handleTabRemoved(tabId).catch((error) => {
    console.warn("handleTabRemoved:", error?.message || error);
  });
});

async function notifyCleanupResult(result) {
  if (!chrome.notifications) return;
  const stored = await storageGet(["notifyEnabled"]);
  if (stored.notifyEnabled === false) return;
  let key = "notifFailed";
  if (result?.success) key = "notifSuccess";
  else if (result?.partial) key = "notifPartial";
  await I18N.load();

  try {
    chrome.notifications.create(
      "",
      {
        type: "basic",
        iconUrl: chrome.runtime.getURL("assets/icon128.png"),
        title: "Lumina",
        message: I18N.t(key),
        silent: true
      },
      () => {
        if (chrome.runtime.lastError) {
          console.warn("notifications.create:", chrome.runtime.lastError.message);
        }
      }
    );
  } catch (error) {
    console.warn("notifyCleanupResult:", error?.message || error);
  }
}

async function loadAutoSettings() {
  const stored = await storageGet([
    "autoCleanStartup",
    "autoSchedule",
    "autoCleanOptions",
    "autoCleanRange"
  ]);
  return {
    startup: Boolean(stored.autoCleanStartup),
    schedule: sanitizeSchedule(stored.autoSchedule),
    options: stored.autoCleanOptions
      ? sanitizeOptions(stored.autoCleanOptions)
      : { ...DEFAULT_AUTO_OPTIONS },
    range: sanitizeAutoRange(stored.autoCleanRange)
  };
}

async function runAutoCleanup(source) {
  const settings = await loadAutoSettings();
  if (source === "startup" && !settings.startup) return;
  if (source === "schedule" && settings.schedule === "off") return;
  if (!hasCleanupOption(settings.options)) return;

  try {
    const result = await runCleanup(settings.options, {
      since: rangeSince(settings.range),
      source
    });
    await notifyCleanupResult(result);
  } catch (error) {
    console.warn(`${source} cleanup:`, error?.message || error);
    await notifyCleanupResult({ success: false });
  }
}

async function syncAutoAlarm() {
  if (!chrome.alarms) return;
  try {
    await new Promise((resolve) => chrome.alarms.clear(SCHEDULE_ALARM, () => resolve()));
    const stored = await storageGet(["autoSchedule"]);
    const period = AUTO_SCHEDULES[sanitizeSchedule(stored.autoSchedule)];
    if (period) {
      chrome.alarms.create(SCHEDULE_ALARM, { periodInMinutes: period });
    }
  } catch (error) {
    console.warn("syncAutoAlarm:", error?.message || error);
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name !== SCHEDULE_ALARM) return;
  runAutoCleanup("schedule").catch((error) => {
    console.warn("runAutoCleanup schedule:", error?.message || error);
  });
});

chrome.runtime.onStartup.addListener(() => {
  syncAutoAlarm();
  runAutoCleanup("startup").catch((error) => {
    console.warn("runAutoCleanup startup:", error?.message || error);
  });
});

// ── Mises à jour (GitHub Releases) ───────────────────────
function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value || ""));
  return match ? match.slice(1).map(Number) : null;
}

function newerVersion(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i += 1) {
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

function releasePageUrl(version) {
  return `${RELEASE_TAG_PREFIX}${version}`;
}

function pickRelease(release) {
  if (!release || release.draft || release.prerelease) return null;
  const version = String(release.tag_name || "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) return null;
  return { version, page: releasePageUrl(version) };
}

// Repli sans l'API GitHub (sa limite est vite atteinte sur un réseau partagé).
async function findRelease() {
  const response = await fetch(UPDATE_RELEASES_LATEST, {
    method: "HEAD",
    cache: "no-cache",
    credentials: "omit"
  });
  if (!response.ok) {
    throw new Error(`GitHub: HTTP ${response.status}`);
  }
  const match = /\/releases\/tag\/v(\d+\.\d+\.\d+)\/?$/.exec(
    new URL(response.url).pathname
  );
  if (!match) {
    throw new Error("GitHub: version introuvable");
  }
  const version = match[1];
  return { version, page: releasePageUrl(version) };
}

async function fetchLatestRelease() {
  let apiError = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const response = await fetch(UPDATE_API, {
      cache: "no-cache",
      credentials: "omit",
      headers: { accept: "application/vnd.github+json" },
      signal: controller.signal
    }).finally(() => clearTimeout(timer));
    if (response.ok) return pickRelease(await response.json());
    if (response.status === 404) return null;
    apiError = new Error(`GitHub: HTTP ${response.status}`);
  } catch (reason) {
    apiError = reason;
  }
  try {
    return await findRelease();
  } catch (reason) {
    throw apiError || reason;
  }
}

async function getUpdateState() {
  const stored = await storageGet(["luminaUpdate", "luminaUpdateDismissed"]);
  const currentVersion = chrome.runtime.getManifest().version;
  const saved = stored.luminaUpdate || {};
  const release = saved.release && newerVersion(saved.release.version, currentVersion)
    ? { version: saved.release.version, page: releasePageUrl(saved.release.version) }
    : null;
  return {
    currentVersion,
    release,
    checkedAt: typeof saved.checkedAt === "number" ? saved.checkedAt : 0,
    lastError: saved.lastError || null,
    dismissedVersion: stored.luminaUpdateDismissed || ""
  };
}

async function checkForUpdate(force = false) {
  if (force) {
    await storageSet({ luminaUpdateDismissed: "" });
  }
  const stored = (await storageGet(["luminaUpdate"])).luminaUpdate || {};
  if (!force && stored.checkedAt && Date.now() - stored.checkedAt < UPDATE_CHECK_INTERVAL) {
    return getUpdateState();
  }
  let next;
  try {
    next = { release: await fetchLatestRelease(), checkedAt: Date.now(), lastError: null };
  } catch (reason) {
    next = { ...stored, checkedAt: Date.now(), lastError: String(reason?.message || reason) };
  }
  await storageSet({ luminaUpdate: next });
  return getUpdateState();
}

async function dismissUpdate() {
  const state = await getUpdateState();
  await storageSet({ luminaUpdateDismissed: state.release?.version || "" });
  return getUpdateState();
}

// ── Handlers ─────────────────────────────────────────────
const messageHandlers = {
  async getStats() {
    return buildStats();
  },

  async clearData(request) {
    const opts = sanitizeOptions(request?.options);
    const since = Number.isFinite(request?.since) && request.since > 0 ? request.since : 0;
    return runCleanup(opts, { since, source: "manual" });
  },

  async clearSite(request) {
    const domain = normalizeSiteInput(request?.domain);
    if (!domain) throw new Error("Site invalide");

    const summary = await performSiteCleanup(domain, "site");
    if (!summary) {
      throw new Error("Site protégé par une exception");
    }
    return { success: true, summary };
  },

  async getExceptions() {
    return { exceptions: await getExceptions() };
  },

  addException(request) {
    return addException(request?.domain);
  },

  removeException(request) {
    return removeException(request?.domain);
  },

  async getDashboardState() {
    const stored = await storageGet([
      "luminaHistory",
      "autoCleanTabClose",
      "autoCleanStartup",
      "notifyEnabled",
      "autoSchedule",
      "autoCleanOptions",
      "autoCleanRange"
    ]);
    const exceptions = await getExceptions();
    return {
      exceptions,
      history: sanitizeHistory(stored.luminaHistory),
      autoCleanTabClose: Boolean(stored.autoCleanTabClose),
      autoCleanStartup: Boolean(stored.autoCleanStartup),
      notifyEnabled: stored.notifyEnabled !== false,
      autoSchedule: sanitizeSchedule(stored.autoSchedule),
      autoOptions: stored.autoCleanOptions
        ? sanitizeOptions(stored.autoCleanOptions)
        : { ...DEFAULT_AUTO_OPTIONS },
      autoCleanRange: sanitizeAutoRange(stored.autoCleanRange)
    };
  },

  async previewCloseTabs(request) {
    const since = Number.isFinite(request?.since) && request.since > 0 ? request.since : 0;
    const exceptions = await getExceptions();
    const tabs = await closableTabs(since, exceptions);
    return {
      count: tabs.filter((tab) => tab.id !== undefined && tab.id !== null).length
    };
  },

  async setAutoSetting(request) {
    const key = request?.key;
    let value;
    if (key === "autoCleanTabClose" || key === "autoCleanStartup" || key === "notifyEnabled") {
      value = Boolean(request?.value);
    } else if (key === "autoSchedule") {
      value = sanitizeSchedule(request?.value);
    } else if (key === "autoCleanRange") {
      value = sanitizeAutoRange(request?.value);
    } else if (key === "autoCleanOptions") {
      value = sanitizeOptions(request?.value);
    } else {
      throw new Error("Réglage inconnu");
    }
    await storageSet({ [key]: value });
    if (key === "autoSchedule") await syncAutoAlarm();
    return { success: true, key, value };
  },

  async resetStats() {
    await storageSet({ lastCleaned: null, luminaHistory: [] });
    return { success: true };
  },

  checkUpdate: (request) => checkForUpdate(request?.force === true),

  dismissUpdate: () => dismissUpdate()
};

// ── Routeur de messages ──────────────────────────────────
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request?.action === "progress") return false;

  const handler = messageHandlers?.[request?.action];

  if (!handler) {
    sendResponse({
      success: false,
      error: `Action inconnue : ${request?.action || "inconnue"}`
    });
    return false;
  }

  Promise.resolve()
    .then(() => handler(request, _sender))
    .then(sendResponse)
    .catch((error) => {
      sendResponse({
        success: false,
        error: error?.message || "Erreur inconnue"
      });
    });

  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.luminaLang) {
    I18N.setLang(changes.luminaLang.newValue);
  }
});

// Initialise le suivi des onglets et les alarmes au démarrage du service worker.
initTabMap();
syncAutoAlarm();
