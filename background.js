import {
  addClip,
  clearUnfavorited,
  clipsEqual,
  removeClip,
  restoreClip,
  sanitizeClips,
  toggleFavorite,
} from "./lib/store.js";

const STORAGE_KEY = "clips";

function clearBadge() {
  void chrome.action.setBadgeText({ text: "" }).catch(() => {});
}

clearBadge();
chrome.runtime.onInstalled.addListener(clearBadge);
chrome.runtime.onStartup.addListener(clearBadge);

let chain = Promise.resolve();

function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.then(
    () => {},
    () => {},
  );
  return run;
}

async function readClips() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  return sanitizeClips(data[STORAGE_KEY]);
}

async function writeClips(clips) {
  const clean = sanitizeClips(clips);
  await chrome.storage.local.set({ [STORAGE_KEY]: clean });
  return clean;
}

async function update(transform) {
  const current = await readClips();
  const next = transform(current);
  const saved = await writeClips(next);
  return { ok: true, clips: saved };
}

async function insertIntoPage(text, requestedTabId) {
  if (typeof text !== "string" || text.length === 0) {
    return { ok: false, reason: "empty" };
  }
  // The popup passes its own window's active tab. A service worker has no
  // current window, so lastFocusedWindow is only the fallback.
  let tabId = Number.isInteger(requestedTabId) ? requestedTabId : null;
  if (!tabId) {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabId = tab?.id ?? null;
  }
  if (!tabId) return { ok: false, reason: "no-tab" };

  const stored = await chrome.storage.session.get("lastFocus");
  const lastFocus = stored.lastFocus;
  const frameId = lastFocus && lastFocus.tabId === tabId ? lastFocus.frameId : 0;

  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "INSERT_TEXT", text }, { frameId });
    return response || { ok: false, reason: "no-response" };
  } catch {
    if (frameId !== 0) {
      try {
        const response = await chrome.tabs.sendMessage(tabId, { type: "INSERT_TEXT", text });
        return response || { ok: false, reason: "no-response" };
      } catch {
        return { ok: false, reason: "unreachable" };
      }
    }
    return { ok: false, reason: "unreachable" };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return undefined;

  if (message.type === "NOTE_FOCUS") {
    if (sender.tab?.id != null) {
      void chrome.storage.session.set({
        lastFocus: {
          tabId: sender.tab.id,
          frameId: sender.frameId ?? 0,
          at: Date.now(),
        },
      });
    }
    return undefined;
  }

  const jobs = {
    ADD_CLIP: async () => {
      const current = await readClips();
      const next = addClip(current, {
        text: message.text,
        source: message.source,
        truncated: message.truncated === true,
        favorited: message.favorited === true,
      });
      if (clipsEqual(current, next)) return { ok: true, count: current.length, clips: current };
      const saved = await writeClips(next);
      return { ok: true, count: saved.length, clips: saved };
    },
    GET_CLIPS: async () => ({ ok: true, clips: await readClips() }),
    TOGGLE_FAVORITE: () => update((clips) => toggleFavorite(clips, message.id)),
    DELETE_CLIP: () => update((clips) => removeClip(clips, message.id)),
    CLEAR_UNFAVORITED: () => update((clips) => clearUnfavorited(clips)),
    RESTORE_CLIP: () => update((clips) => restoreClip(clips, message.item, message.index)),
    INSERT_TEXT: () => insertIntoPage(message.text, message.tabId),
  };

  const job = jobs[message.type];
  if (!job) return undefined;

  enqueue(job)
    .then((result) => sendResponse(result))
    .catch((error) => {
      sendResponse({ ok: false, error: error?.message || String(error) });
    });
  return true;
});
