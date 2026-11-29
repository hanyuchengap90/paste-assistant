// Local clip list. Newest first. Nothing in this file touches the network.

export const MAX_ITEMS = 50;
export const MAX_TEXT_LENGTH = 50000;

const COALESCE_MS = 800;
const SOURCES = new Set(["copy", "cut", "paste", "manual"]);
const VISIBLE_TEXT = /[^\s\u200b\u200c\u200d\ufeff]/;

export function isRecordable(text) {
  return hasVisibleText(text);
}

export function createId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function hasVisibleText(text) {
  return typeof text === "string" && VISIBLE_TEXT.test(text);
}

function oldestOf(clips, predicate) {
  let best = null;
  let bestIndex = -1;
  clips.forEach((item, index) => {
    if (!predicate(item)) return;
    if (
      best === null ||
      item.createdAt < best.createdAt ||
      (item.createdAt === best.createdAt && index > bestIndex)
    ) {
      best = item;
      bestIndex = index;
    }
  });
  return best;
}

// Drop the oldest unfavorited clip first. protectId (the clip just added or
// restored) is kept unless dropping it is the only way to stay within 50.
export function enforceLimit(clips, protectId = null) {
  const next = clips.slice();
  while (next.length > MAX_ITEMS) {
    const keep = (item) => item.id !== protectId;
    const victim =
      oldestOf(next, (item) => !item.favorited && keep(item)) ||
      oldestOf(next, (item) => item.favorited && keep(item)) ||
      oldestOf(next, () => true);
    if (!victim) break;
    const at = next.findIndex((item) => item.id === victim.id);
    if (at === -1) break;
    next.splice(at, 1);
  }
  return next;
}

export function sanitizeClips(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const clips = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.id !== "string" || item.id.length === 0 || item.id.length > 80) continue;
    if (typeof item.text !== "string") continue;
    const text = item.text.slice(0, MAX_TEXT_LENGTH);
    if (!hasVisibleText(text)) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    clips.push({
      id: item.id,
      text,
      createdAt:
        typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
          ? item.createdAt
          : 0,
      favorited: item.favorited === true,
      source: SOURCES.has(item.source) ? item.source : "copy",
      truncated: item.truncated === true || item.text.length > MAX_TEXT_LENGTH,
    });
  }
  return enforceLimit(clips);
}

export function clipsEqual(left, right) {
  if (left.length !== right.length) return false;
  return left.every((clip, index) => {
    const other = right[index];
    return (
      other &&
      clip.id === other.id &&
      clip.text === other.text &&
      clip.createdAt === other.createdAt &&
      clip.favorited === other.favorited &&
      clip.source === other.source &&
      clip.truncated === other.truncated
    );
  });
}

export function addClip(clips, input, now = Date.now()) {
  const base = sanitizeClips(clips);
  const raw = typeof input?.text === "string" ? input.text : "";
  const truncatedByLength = raw.length > MAX_TEXT_LENGTH;
  const text = raw.slice(0, MAX_TEXT_LENGTH);
  if (!hasVisibleText(text)) return base;

  const source = SOURCES.has(input.source) ? input.source : "copy";
  const truncated = truncatedByLength || input.truncated === true;
  const wantFavorite = input.favorited === true;
  const index = base.findIndex((item) => item.text === text);

  if (index !== -1) {
    const current = base[index];
    const nextTruncated = Boolean(truncated || current.truncated);
    if (
      index === 0 &&
      current.source === source &&
      current.truncated === nextTruncated &&
      now - current.createdAt < COALESCE_MS &&
      (!wantFavorite || current.favorited)
    ) {
      return base;
    }
    const updated = {
      ...current,
      createdAt: now,
      source,
      truncated: nextTruncated,
      favorited: wantFavorite || current.favorited,
    };
    const next = base.filter((item) => item.id !== current.id);
    next.unshift(updated);
    return enforceLimit(next, updated.id);
  }

  let id = typeof input.id === "string" && input.id ? input.id : createId();
  if (base.some((item) => item.id === id)) id = createId();
  const item = {
    id,
    text,
    createdAt: now,
    favorited: wantFavorite,
    source,
    truncated: Boolean(truncated),
  };
  return enforceLimit([item, ...base], item.id);
}

export function toggleFavorite(clips, id) {
  return sanitizeClips(clips).map((item) =>
    item.id === id ? { ...item, favorited: !item.favorited } : item,
  );
}

export function removeClip(clips, id) {
  return sanitizeClips(clips).filter((item) => item.id !== id);
}

export function clearUnfavorited(clips) {
  return sanitizeClips(clips).filter((item) => item.favorited);
}

export function restoreClip(clips, raw, index) {
  const restored = sanitizeClips([raw]);
  if (restored.length === 0) return sanitizeClips(clips);
  const item = restored[0];
  const base = sanitizeClips(clips).filter((clip) => clip.id !== item.id);
  const at = Number.isInteger(index) ? Math.max(0, Math.min(index, base.length)) : 0;
  base.splice(at, 0, item);
  return enforceLimit(base, item.id);
}
