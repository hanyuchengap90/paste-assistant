import { MAX_ITEMS, isRecordable, sanitizeClips } from "../lib/store.js";

const SOURCE_LABEL = { copy: "复制", cut: "剪切", paste: "粘贴", manual: "手记" };

const state = {
  clips: [],
  query: "",
  filter: "all",
  loaded: false,
  error: "",
  confirmingClear: false,
  status: "",
  statusAction: null,
  copiedId: "",
  undo: null,
};

const els = {
  count: document.querySelector("#count"),
  query: document.querySelector("#query"),
  clearQuery: document.querySelector("#clear-query"),
  tabAll: document.querySelector("#tab-all"),
  tabFav: document.querySelector("#tab-fav"),
  favCount: document.querySelector("#fav-count"),
  empty: document.querySelector("#empty"),
  list: document.querySelector("#list"),
  foot: document.querySelector("#foot"),
  status: document.querySelector("#status"),
  clear: document.querySelector("#clear"),
  composer: document.querySelector("#composer"),
  draft: document.querySelector("#draft"),
  draftStar: document.querySelector("#draft-star"),
  draftStarLabel: document.querySelector("#draft-star-label"),
  saveDraft: document.querySelector("#save-draft"),
};

let statusTimer = 0;

function formatWhen(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "较早";
  const delta = Date.now() - timestamp;
  if (delta < 0) {
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  if (delta < 45 * 1000) return "刚刚";
  const minutes = Math.floor(delta / 60000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "昨天";
  if (days < 7) return `${days} 天前`;
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function visibleClips() {
  const query = state.query.trim().toLowerCase();
  return state.clips.filter((clip) => {
    if (state.filter === "fav" && !clip.favorited) return false;
    if (!query) return true;
    return clip.text.toLowerCase().includes(query);
  });
}

function setStatus(text, action = null, timeout = 2800) {
  state.status = text;
  state.statusAction = action;
  window.clearTimeout(statusTimer);
  if (text && timeout > 0) {
    statusTimer = window.setTimeout(() => {
      state.status = "";
      state.statusAction = null;
      if (!state.confirmingClear) renderFoot();
    }, timeout);
  }
  if (!state.confirmingClear) renderFoot();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function starIcon(filled) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M12 3.15 14.62 8.7l6.08.86-4.4 4.24 1.04 6.02L12 16.95 6.66 19.82l1.04-6.02-4.4-4.24 6.08-.86L12 3.15z",
  );
  if (filled) {
    path.setAttribute("fill", "currentColor");
  } else {
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.7");
    path.setAttribute("stroke-linejoin", "round");
  }
  svg.append(path);
  return svg;
}

function button(className, label, action) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.dataset.action = action;
  el.textContent = label;
  return el;
}

function createCard(clip) {
  const item = document.createElement("li");
  item.className = `card${clip.favorited ? " favorited" : ""}${state.copiedId === clip.id ? " is-copied" : ""}`;
  item.dataset.id = clip.id;

  const recall = document.createElement("button");
  recall.type = "button";
  recall.className = "recall";
  recall.dataset.action = "copy";
  recall.title = "复制到剪贴板";
  const text = document.createElement("span");
  text.className = "clip-text";
  text.textContent = clip.text;
  recall.append(text);

  const row = document.createElement("div");
  row.className = "row";
  const meta = document.createElement("div");
  meta.className = "meta";
  const bits = [formatWhen(clip.createdAt), SOURCE_LABEL[clip.source] || "复制"];
  if (clip.truncated) bits.push("已截断");
  meta.textContent = bits.join(" · ");

  const actions = document.createElement("div");
  actions.className = "actions";

  const star = document.createElement("button");
  star.type = "button";
  star.className = "star";
  star.dataset.action = "favorite";
  star.setAttribute("aria-pressed", clip.favorited ? "true" : "false");
  star.setAttribute("aria-label", clip.favorited ? "取消收藏" : "收藏");
  star.title = clip.favorited ? "取消收藏" : "收藏";
  star.append(starIcon(clip.favorited));

  const copyBtn = button("word", "复制", "copy");
  copyBtn.title = "复制到剪贴板";
  const insertBtn = button("word", "插入", "insert");
  insertBtn.title = "插入到网页里刚才点过的输入框";
  const deleteBtn = button("danger", "删除", "delete");
  deleteBtn.title = "删除这条记录";
  actions.append(star, copyBtn, insertBtn, deleteBtn);
  row.append(meta, actions);
  item.append(recall, row);
  return item;
}

function fillEmpty(title, body, extra) {
  els.empty.replaceChildren();
  const heading = document.createElement("h2");
  heading.textContent = title;
  const paragraph = document.createElement("p");
  paragraph.textContent = body;
  els.empty.append(heading, paragraph);
  if (typeof extra === "function") extra(els.empty);
}

function renderEmpty(shown) {
  if (shown.length > 0 || !state.loaded) {
    els.empty.hidden = state.loaded && shown.length > 0;
    if (!state.loaded && !state.error) {
      els.empty.hidden = false;
      fillEmpty("正在读取", "记录保存在这台电脑上。");
    }
    return;
  }

  els.empty.hidden = false;
  if (state.error) {
    fillEmpty("无法读取记录", "请关闭面板后重试。如果还是不行，到扩展页面重新加载一次。");
    return;
  }
  if (state.query.trim()) {
    fillEmpty("没有匹配的记录", "换一个词，或者清空搜索。", (host) => {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "linkish";
      clear.textContent = "清空搜索";
      clear.addEventListener("click", () => {
        state.query = "";
        els.query.value = "";
        render();
        els.query.focus();
      });
      host.append(clear);
    });
    return;
  }
  if (state.filter === "fav") {
    fillEmpty("还没有收藏", "保存前点输入框旁的星标，或点每条记录上的星标。收藏会留在这里，方便以后一键复制或插入。");
    return;
  }
  fillEmpty("还没有记录", "在网页里复制，或在上面的框里直接写下一段文字。", (host) => {
    const steps = document.createElement("ol");
    ["在上面输入或粘贴文字，点「保存」；点星标再保存就会收藏", "也可以在网页中复制，记录会自动出现", "点记录即可再次复制，也可以插入到刚才的输入框"].forEach(
      (step) => {
        const li = document.createElement("li");
        li.textContent = step;
        steps.append(li);
      },
    );
    host.append(steps);
  });
}

function renderList() {
  const shown = visibleClips();
  const scrollTop = els.list.scrollTop;
  els.list.replaceChildren();
  const hideList = !state.loaded || shown.length === 0;
  els.list.hidden = hideList;
  if (!hideList) {
    const fragment = document.createDocumentFragment();
    shown.forEach((clip) => fragment.append(createCard(clip)));
    els.list.append(fragment);
    els.list.scrollTop = scrollTop;
  }
  renderEmpty(shown);
}

function renderChrome() {
  const favoriteCount = state.clips.filter((clip) => clip.favorited).length;
  els.count.textContent = `${state.clips.length} / ${MAX_ITEMS}`;
  els.count.classList.toggle("is-full", state.clips.length >= MAX_ITEMS);
  els.favCount.textContent = String(favoriteCount);
  els.tabAll.setAttribute("aria-selected", state.filter === "all" ? "true" : "false");
  els.tabFav.setAttribute("aria-selected", state.filter === "fav" ? "true" : "false");
  els.clearQuery.hidden = state.query.length === 0;
}

function renderFoot() {
  els.foot.classList.toggle("is-confirm", state.confirmingClear);
  if (state.confirmingClear) {
    const unfavorited = state.clips.filter((clip) => !clip.favorited).length;
    els.foot.replaceChildren();
    const ask = document.createElement("span");
    ask.className = "ask";
    ask.textContent = unfavorited > 0 ? `清除 ${unfavorited} 条未收藏记录？` : "没有未收藏的记录";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "cancel";
    cancel.textContent = "取消";
    cancel.addEventListener("click", () => {
      state.confirmingClear = false;
      renderFoot();
    });
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "confirm";
    confirm.textContent = "清除";
    confirm.disabled = unfavorited === 0;
    confirm.addEventListener("click", () => {
      clearUnfavorited();
    });
    els.foot.append(ask, cancel, confirm);
    return;
  }

  els.foot.replaceChildren();
  const status = document.createElement("p");
  status.id = "status";
  status.className = "status";
  status.setAttribute("role", "status");
  if (state.status) {
    const label = document.createElement("span");
    label.textContent = state.status;
    status.append(label);
    if (state.statusAction) {
      const action = document.createElement("button");
      action.type = "button";
      action.className = "text-btn";
      action.textContent = state.statusAction.label;
      action.addEventListener("click", () => {
        state.statusAction?.run();
      });
      status.append(action);
    }
  }
  const clear = document.createElement("button");
  clear.type = "button";
  clear.id = "clear";
  clear.className = "text-btn";
  clear.textContent = "清除未收藏";
  const unfavorited = state.clips.filter((clip) => !clip.favorited).length;
  clear.disabled = unfavorited === 0;
  clear.title = unfavorited === 0 ? "没有未收藏的记录" : "删除未收藏的记录，收藏会保留";
  clear.addEventListener("click", () => {
    state.confirmingClear = true;
    renderFoot();
  });
  els.foot.append(status, clear);
  els.status = status;
  els.clear = clear;
}

function render() {
  renderChrome();
  renderList();
  if (!state.confirmingClear) renderFoot();
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (response?.clips) state.clips = sanitizeClips(response.clips);
  return response;
}

async function recall(clip, card) {
  const ok = await copyText(clip.text);
  state.copiedId = ok ? clip.id : "";
  setStatus(ok ? "已复制到剪贴板" : "复制失败，请再试一次");
  renderList();
  if (card) card.classList.toggle("is-copied", ok);
}

async function insert(clip) {
  const copied = await copyText(clip.text);
  let tabId;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  } catch {
    tabId = undefined;
  }
  let response = null;
  try {
    response = await send({ type: "INSERT_TEXT", text: clip.text, tabId });
  } catch {
    response = { ok: false, reason: "unreachable" };
  }
  if (response?.ok) {
    setStatus("已插入到页面");
    return;
  }
  if (copied) {
    setStatus("已复制。请先在网页输入框里点一下，再按「插入」");
    return;
  }
  setStatus("没能插入，也没能写入剪贴板");
}

async function toggleFavorite(id) {
  try {
    const response = await send({ type: "TOGGLE_FAVORITE", id });
    if (!response?.ok) setStatus("收藏没有保存成功");
    render();
  } catch {
    setStatus("收藏没有保存成功");
  }
}

async function deleteClip(clip) {
  const index = state.clips.findIndex((item) => item.id === clip.id);
  try {
    const response = await send({ type: "DELETE_CLIP", id: clip.id });
    if (!response?.ok) {
      setStatus("删除失败");
      return;
    }
    state.undo = { clip, index };
    setStatus("已删除", {
      label: "撤销",
      run: () => {
        restoreDeleted();
      },
    }, 5000);
    render();
  } catch {
    setStatus("删除失败");
  }
}

async function restoreDeleted() {
  const undo = state.undo;
  state.undo = null;
  if (!undo) return;
  try {
    const response = await send({ type: "RESTORE_CLIP", item: undo.clip, index: undo.index });
    setStatus(response?.ok ? "已恢复" : "恢复失败");
    render();
  } catch {
    setStatus("恢复失败");
  }
}

async function clearUnfavorited() {
  state.confirmingClear = false;
  try {
    const response = await send({ type: "CLEAR_UNFAVORITED" });
    setStatus(response?.ok ? "已清除未收藏" : "清除失败");
    render();
  } catch {
    setStatus("清除失败");
    render();
  }
}

function setDraftStar(on) {
  els.draftStar.setAttribute("aria-pressed", on ? "true" : "false");
  els.draftStar.replaceChildren(starIcon(on));
  els.draftStarLabel.classList.toggle("is-on", on);
}

function syncSaveButton() {
  els.saveDraft.disabled = !isRecordable(els.draft.value);
}

async function saveDraft() {
  const text = els.draft.value;
  if (!isRecordable(text)) {
    setStatus("没有可保存的文字");
    syncSaveButton();
    return;
  }
  const favorited = els.draftStar.getAttribute("aria-pressed") === "true";
  try {
    const response = await send({ type: "ADD_CLIP", text, source: "manual", favorited });
    if (!response?.ok) {
      setStatus("没有保存成功");
      return;
    }
    els.draft.value = "";
    setDraftStar(false);
    syncSaveButton();
    setStatus(favorited ? "已保存并收藏" : "已保存");
    render();
    els.list.scrollTop = 0;
  } catch {
    setStatus("没有保存成功");
  }
}

els.draft.addEventListener("input", syncSaveButton);

els.draft.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    saveDraft();
  }
});

els.draftStar.addEventListener("click", () => {
  setDraftStar(els.draftStar.getAttribute("aria-pressed") !== "true");
});

els.composer.addEventListener("submit", (event) => {
  event.preventDefault();
  saveDraft();
});

els.query.addEventListener("input", () => {
  state.query = els.query.value;
  state.confirmingClear = false;
  render();
});

els.clearQuery.addEventListener("click", () => {
  state.query = "";
  els.query.value = "";
  render();
  els.query.focus();
});

els.tabAll.addEventListener("click", () => {
  state.filter = "all";
  render();
});

els.tabFav.addEventListener("click", () => {
  state.filter = "fav";
  render();
});

els.list.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const control = target?.closest("button[data-action]");
  const card = target?.closest(".card");
  if (!control || !card) return;
  const clip = state.clips.find((item) => item.id === card.dataset.id);
  if (!clip) return;
  const action = control.dataset.action;
  if (action === "copy") recall(clip, card);
  if (action === "insert") insert(clip);
  if (action === "favorite") toggleFavorite(clip.id);
  if (action === "delete") deleteClip(clip);
});

let revision = 0;

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.clips) return;
  revision += 1;
  state.clips = sanitizeClips(changes.clips.newValue);
  state.loaded = true;
  state.error = "";
  render();
});

async function load() {
  const seen = revision;
  try {
    const response = await chrome.runtime.sendMessage({ type: "GET_CLIPS" });
    if (revision !== seen) return;
    if (!response?.ok) throw new Error(response?.error || "read failed");
    state.clips = sanitizeClips(response.clips);
    state.error = "";
  } catch {
    if (revision !== seen) return;
    state.error = "read-failed";
  } finally {
    if (revision === seen) {
      state.loaded = true;
      render();
    }
  }
}

setDraftStar(false);
syncSaveButton();
render();
load();
