"use strict";

// Keep in sync with MAX_TEXT_LENGTH in lib/store.js.
const MAX_TEXT_LENGTH = 50000;
const TEXT_INPUT_TYPES = new Set(["", "text", "search", "url", "tel", "email", "number"]);

let lastEditable = null;
let lastRange = null;

function editableFromEvent(event) {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [];
  let field = null;
  let rich = null;
  for (const node of path) {
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
      field = node;
      break;
    }
    if (!rich && node instanceof HTMLElement && node.isContentEditable) rich = node;
  }
  return { field, rich };
}

function isSensitiveField(el) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password" || type === "hidden") return true;
  }
  const autocomplete = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (autocomplete.split(/\s+/).some((token) => token.includes("password"))) return true;
  const hint = `${el.getAttribute("name") || ""} ${el.id || ""}`.toLowerCase();
  if (/(password|passwd|(^|[^a-z])pwd([^a-z]|$))/.test(hint)) return true;
  return false;
}

function isPlainTextField(el) {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (!(el instanceof HTMLInputElement) || el.readOnly || el.disabled) return false;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  return TEXT_INPUT_TYPES.has(type);
}

function noteFocus() {
  chrome.runtime.sendMessage({ type: "NOTE_FOCUS" }).catch(() => {});
}

function saveRange() {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  lastRange = selection.getRangeAt(0).cloneRange();
}

function remember(text, source) {
  if (typeof text !== "string" || !/[^\s\u200b\u200c\u200d\ufeff]/.test(text)) return;
  const truncated = text.length > MAX_TEXT_LENGTH;
  chrome.runtime
    .sendMessage({
      type: "ADD_CLIP",
      text: truncated ? text.slice(0, MAX_TEXT_LENGTH) : text,
      source,
      truncated,
    })
    .catch(() => {});
}

function selectedFieldText(field) {
  try {
    if (typeof field.selectionStart === "number" && typeof field.selectionEnd === "number") {
      return field.value.slice(field.selectionStart, field.selectionEnd);
    }
  } catch {
    return "";
  }
  return "";
}

function captureClipboard(event, source) {
  if (!event.isTrusted) return;
  const { field } = editableFromEvent(event);
  if (isSensitiveField(field)) return;
  const active = document.activeElement;
  if (isSensitiveField(active) && field === active) return;

  let selected = "";
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    selected = selectedFieldText(field);
  }
  if (!selected) selected = window.getSelection?.()?.toString() ?? "";
  // Never read clipboardData while a password field is involved; the selection
  // above is enough for ordinary text, and getData could echo a password.
  if (isSensitiveField(active) && !selected) return;

  let custom = "";
  if (!isSensitiveField(active)) {
    try {
      custom = event.clipboardData?.getData("text/plain") || "";
    } catch {
      custom = "";
    }
  }
  const text = event.defaultPrevented && custom ? custom : selected || custom;
  remember(text, source);
}

function capturePaste(event) {
  if (!event.isTrusted) return;
  const { field } = editableFromEvent(event);
  if (isSensitiveField(field) || isSensitiveField(document.activeElement)) return;
  let text = "";
  try {
    text = event.clipboardData?.getData("text/plain") || "";
  } catch {
    text = "";
  }
  remember(text, "paste");
}

function rangeInElement(range, el) {
  if (!range) return false;
  const node = range.commonAncestorContainer;
  return node === el || el.contains(node);
}

function insertIntoField(el, text) {
  const start = typeof el.selectionStart === "number" ? el.selectionStart : el.value.length;
  const end = typeof el.selectionEnd === "number" ? el.selectionEnd : start;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const prototype = Object.getPrototypeOf(el);
  const descriptor =
    Object.getOwnPropertyDescriptor(prototype, "value") ||
    Object.getOwnPropertyDescriptor(
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      "value",
    );
  if (descriptor?.set) descriptor.set.call(el, next);
  else el.value = next;
  const caret = start + text.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // Some input types do not support a caret.
  }
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function insertIntoRich(el, text) {
  const selection = window.getSelection();
  if (
    lastRange &&
    lastRange.startContainer.isConnected &&
    rangeInElement(lastRange, el) &&
    selection
  ) {
    selection.removeAllRanges();
    selection.addRange(lastRange);
  }
  if (document.execCommand("insertText", false, text)) return;
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode(text));
    return;
  }
  el.append(document.createTextNode(text));
}

function insertText(text) {
  if (typeof text !== "string" || text.length === 0) return { ok: false, reason: "empty" };
  const el = lastEditable;
  if (!(el instanceof HTMLElement) || !el.isConnected) return { ok: false, reason: "no-target" };
  if (isSensitiveField(el)) return { ok: false, reason: "sensitive" };

  el.focus();
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (!isPlainTextField(el)) return { ok: false, reason: "no-target" };
    insertIntoField(el, text);
    return { ok: true };
  }
  if (el.isContentEditable) {
    insertIntoRich(el, text);
    return { ok: true };
  }
  return { ok: false, reason: "no-target" };
}

document.addEventListener(
  "focusin",
  (event) => {
    const { field, rich } = editableFromEvent(event);
    if (field) {
      if (!isPlainTextField(field) || isSensitiveField(field)) return;
      lastEditable = field;
      lastRange = null;
      noteFocus();
      return;
    }
    if (rich && !isSensitiveField(rich)) {
      lastEditable = rich;
      saveRange();
      noteFocus();
    }
  },
  true,
);

document.addEventListener("selectionchange", () => {
  if (!(lastEditable instanceof HTMLElement) || !lastEditable.isContentEditable) return;
  saveRange();
});

// Bubble phase: the page's own copy handler has already run, so a custom
// clipboard payload is visible, and the selection is still intact.
document.addEventListener("copy", (event) => captureClipboard(event, "copy"));
document.addEventListener("cut", (event) => captureClipboard(event, "cut"));
document.addEventListener("paste", (event) => capturePaste(event));

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "INSERT_TEXT") return undefined;
  sendResponse(insertText(message.text));
  return undefined;
});
