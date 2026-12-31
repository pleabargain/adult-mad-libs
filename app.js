// Thin host for the Blood/WebAssembly Mad Libs engine (madlibs.wasm).
// The engine owns the prompts, prompt variants, story templates, blank filling, HTML escaping and seeding.
// This file owns the DOM, text size, saving and sharing.

const SAVED_KEY = "adult-madlibs-saved-v1";
const FONT_KEY = "adult-madlibs-fontsize-v1";
const STORY_COUNT_FALLBACK = 10;
const FONT_DEFAULT = 17;
const FONT_MIN = 14;
const FONT_MAX = 26;

const els = {
  select: document.querySelector("#story-select"),
  surprise: document.querySelector("#surprise"),
  reshuffle: document.querySelector("#reshuffle"),
  status: document.querySelector("#status"),
  form: document.querySelector("#prompt-form"),
  prompts: document.querySelector("#prompts"),
  generate: document.querySelector("#generate"),
  clear: document.querySelector("#clear"),
  result: document.querySelector("#result"),
  title: document.querySelector("#story-title"),
  output: document.querySelector("#story-output"),
  speak: document.querySelector("#speak"),
  save: document.querySelector("#save"),
  download: document.querySelector("#download"),
  copy: document.querySelector("#copy"),
  shareX: document.querySelector("#share-x"),
  shareFb: document.querySelector("#share-fb"),
  shareTelegram: document.querySelector("#share-telegram"),
  shareSms: document.querySelector("#share-sms"),
  shareNative: document.querySelector("#share-native"),
  shareStatus: document.querySelector("#share-status"),
  savedList: document.querySelector("#saved-list"),
  savedEmpty: document.querySelector("#saved-empty"),
  toast: document.querySelector("#toast"),
  fontDown: document.querySelector("#font-down"),
  fontUp: document.querySelector("#font-up"),
  fontValue: document.querySelector("#font-value"),
};

let engine = null; // { count, meta(i), prompts(i, seed), fill(i, answers, html), pick(seed) }
let stories = [];   // [{ title, prompts: [] }]
let current = 0;
let currentSeed = 0;
let currentStory = null; // { index, title, html, plain, answers }

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => els.toast.classList.remove("show"), 2200);
}

function randomSeed() {
  return (Math.random() * 0xffffffff) >>> 0;
}

async function loadEngine() {
  const bytes = await (await fetch("madlibs.wasm")).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const w = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  // Calls a Blood export that writes UTF-8 into an out buffer and returns the full length.
  function readOut(invoke, cap = 8192) {
    for (let tries = 0; tries < 6; tries++) {
      const ptr = w.blood_alloc(cap, 16) >>> 0;
      if (!ptr) throw new Error("WebAssembly is out of memory");
      try {
        const n = invoke(ptr, cap) >>> 0;
        if (n <= cap) {
          return decoder.decode(new Uint8Array(w.memory.buffer, ptr, n));
        }
        cap = n + 16;
      } finally {
        w.blood_free(ptr, cap);
      }
    }
    throw new Error("Story text is too big for the buffer");
  }

  function withInput(text, call) {
    const bytes = encoder.encode(text);
    const ptr = w.blood_alloc(Math.max(bytes.length, 1), 16) >>> 0;
    if (!ptr) throw new Error("WebAssembly is out of memory");
    new Uint8Array(w.memory.buffer, ptr, bytes.length).set(bytes);
    try {
      return call(ptr, bytes.length);
    } finally {
      w.blood_free(ptr, bytes.length);
    }
  }

  return {
    count: w.ml_count() >>> 0,
    pick: (seed) => w.ml_pick(seed >>> 0) >>> 0,
    meta: (i) => readOut((p, c) => w.ml_meta(i, p, c)),
    prompts: (i, seed) => readOut((p, c) => w.ml_prompts(i, seed >>> 0, p, c)),
    fill: (i, answers, html) =>
      readOut((p, c) =>
        withInput(answers.join("\n"), (ip, il) => w.ml_fill(i, ip, il, p, c, html ? 1 : 0))
      ),
  };
}

function initStories() {
  stories = [];
  for (let i = 0; i < engine.count; i++) {
    const lines = engine.meta(i).split("\n");
    const title = lines.shift() || `Story ${i + 1}`;
    stories.push({ title, prompts: lines.filter((l) => l.trim() !== "") });
  }
  els.select.innerHTML = "";
  stories.forEach((s, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = s.title;
    els.select.append(opt);
  });
  els.select.disabled = false;
  els.generate.disabled = false;
}

function renderPrompts(index, seed = randomSeed()) {
  current = index;
  currentSeed = seed >>> 0;
  els.select.value = String(index);
  const lines = engine.prompts(index, currentSeed).split("\n");
  lines.shift();
  const prompts = lines.filter((l) => l.trim() !== "");
  stories[index].prompts = prompts;

  els.prompts.innerHTML = "";
  prompts.forEach((prompt, i) => {
    const text = prompt.replace(/^Improv:\s*/i, "");
    const field = document.createElement("div");
    field.className = "field";

    const label = document.createElement("label");
    label.htmlFor = `answer-${i}`;
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = String(i + 1);
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = "Improv";
    label.append(num, tag, document.createTextNode(` ${text}`));

    const input = document.createElement("input");
    input.type = "text";
    input.id = `answer-${i}`;
    input.name = `answer-${i}`;
    input.maxLength = 80;
    input.placeholder = "Your line…";
    input.required = true;

    field.append(label, input);
    els.prompts.append(field);
  });
  els.status.textContent = `${prompts.length} blanks. Say the first thing that comes to mind.`;
  els.status.classList.remove("error");
}

function collectAnswers() {
  return stories[current].prompts.map((_, i) => {
    const el = document.querySelector(`#answer-${i}`);
    return el ? el.value.trim() : "";
  });
}

function showStory(data) {
  currentStory = data;
  els.title.textContent = data.title;
  els.output.innerHTML = data.html; // engine escapes every answer before adding <strong>
  els.result.hidden = false;
  stopSpeaking();
  updateShareLinks();
  els.shareStatus.textContent = "";
  els.result.scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateShareLinks() {
  if (!currentStory) return;
  const pageUrl = location.href.split("#")[0];
  const shareText = `${currentStory.title} (Adults Only Mad Libs)\n\n${currentStory.plain}`;
  const shortText = `${currentStory.title} — my Adult Mad Libs result. Make your own:`;
  els.shareX.href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shortText)}&url=${encodeURIComponent(pageUrl)}`;
  els.shareFb.href = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(pageUrl)}&quote=${encodeURIComponent(shortText)}`;
  els.shareTelegram.href = `https://t.me/share/url?url=${encodeURIComponent(pageUrl)}&text=${encodeURIComponent(shareText)}`;
  els.shareSms.href = `sms:?&body=${encodeURIComponent(`${shareText}\n\n${pageUrl}`)}`;
  els.shareNative.hidden = typeof navigator.share !== "function";
  els.shareX.dataset.text = shareText;
}

// ---- Text size ----
let fontSize = FONT_DEFAULT;

function applyFontSize(px, save) {
  fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(px)));
  document.documentElement.style.fontSize = `${fontSize}px`;
  els.fontValue.textContent = `${Math.round((fontSize / FONT_DEFAULT) * 100)}%`;
  els.fontDown.disabled = fontSize <= FONT_MIN;
  els.fontUp.disabled = fontSize >= FONT_MAX;
  if (save) {
    try { localStorage.setItem(FONT_KEY, String(fontSize)); } catch { /* storage blocked */ }
  }
}

function initFontSize() {
  let saved = FONT_DEFAULT;
  try {
    const raw = Number(localStorage.getItem(FONT_KEY));
    if (Number.isFinite(raw) && raw >= FONT_MIN && raw <= FONT_MAX) saved = raw;
  } catch { /* storage blocked */ }
  applyFontSize(saved, false);
  els.fontDown.addEventListener("click", () => applyFontSize(fontSize - 1, true));
  els.fontUp.addEventListener("click", () => applyFontSize(fontSize + 1, true));
}

// ---- Speech ----
function stopSpeaking() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  els.speak.textContent = "Read aloud";
}

function toggleSpeak() {
  if (!currentStory) return;
  if (!("speechSynthesis" in window)) {
    toast("This browser cannot read aloud");
    return;
  }
  if (window.speechSynthesis.speaking) {
    stopSpeaking();
    return;
  }
  const utterance = new SpeechSynthesisUtterance(currentStory.plain);
  utterance.lang = "en-US";
  utterance.rate = 1;
  utterance.pitch = 1;
  utterance.onend = () => { els.speak.textContent = "Read aloud"; };
  utterance.onerror = () => { els.speak.textContent = "Read aloud"; };
  window.speechSynthesis.speak(utterance);
  els.speak.textContent = "Stop reading";
}

// ---- Saving ----
function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function storeSaved(list) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function saveCurrent() {
  if (!currentStory) return;
  const list = loadSaved();
  list.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: currentStory.title,
    html: currentStory.html,
    plain: currentStory.plain,
    savedAt: new Date().toISOString(),
  });
  if (storeSaved(list.slice(0, 50))) {
    renderSaved();
    toast("Story saved in this browser");
  } else {
    toast("Could not save: browser storage is full or blocked");
  }
}

function renderSaved() {
  const list = loadSaved();
  els.savedList.innerHTML = "";
  els.savedEmpty.hidden = list.length > 0;
  for (const item of list) {
    const li = document.createElement("li");
    li.className = "saved-item";

    const h3 = document.createElement("h3");
    h3.textContent = item.title;
    const when = document.createElement("div");
    when.className = "when";
    when.textContent = new Date(item.savedAt).toLocaleString();
    const preview = document.createElement("p");
    preview.className = "preview";
    preview.textContent = item.plain.slice(0, 180);

    const row = document.createElement("div");
    row.className = "row";

    const open = document.createElement("button");
    open.type = "button";
    open.className = "btn primary";
    open.textContent = "Open";
    open.addEventListener("click", () => {
      currentStory = { index: -1, title: item.title, html: item.html, plain: item.plain };
      els.title.textContent = item.title;
      els.output.innerHTML = item.html;
      els.result.hidden = false;
      stopSpeaking();
      updateShareLinks();
      els.result.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    const dl = document.createElement("button");
    dl.type = "button";
    dl.className = "btn";
    dl.textContent = "Download .txt";
    dl.addEventListener("click", () => downloadText(item.title, item.plain));

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn ghost";
    del.textContent = "Delete";
    del.addEventListener("click", () => {
      const next = loadSaved().filter((x) => x.id !== item.id);
      storeSaved(next);
      renderSaved();
      toast("Deleted");
    });

    row.append(open, dl, del);
    li.append(h3, when, preview, row);
    els.savedList.append(li);
  }
}

function downloadText(title, text) {
  const blob = new Blob([`${title}\n\n${text}\n`], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mad-libs"}.txt`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Events ----
els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!engine) return;
  const answers = collectAnswers();
  const missing = answers.findIndex((a) => a === "");
  if (missing !== -1) {
    toast(`Blank ${missing + 1} is empty`);
    const input = document.querySelector(`#answer-${missing}`);
    if (input) input.focus();
    return;
  }
  try {
    const html = engine.fill(current, answers, true);
    const plain = engine.fill(current, answers, false);
    showStory({ index: current, title: stories[current].title, html, plain, answers });
    els.status.textContent = "Done. Read it out loud with a straight face.";
    els.status.classList.remove("error");
  } catch (err) {
    els.status.textContent = `Story failed: ${err.message}`;
    els.status.classList.add("error");
  }
});

els.clear.addEventListener("click", () => {
  document.querySelectorAll("#prompts input").forEach((input) => { input.value = ""; });
  const first = document.querySelector("#prompts input");
  if (first) first.focus();
});

els.select.addEventListener("change", () => {
  renderPrompts(Number(els.select.value));
  els.result.hidden = true;
  stopSpeaking();
});

els.surprise.addEventListener("click", () => {
  if (!engine) return;
  const seed = randomSeed();
  renderPrompts(engine.pick(seed), seed);
  els.result.hidden = true;
  stopSpeaking();
});

els.reshuffle.addEventListener("click", () => {
  if (!engine || !stories.length) return;
  renderPrompts(current);
  els.result.hidden = true;
  stopSpeaking();
  toast("New prompts");
});

els.speak.addEventListener("click", toggleSpeak);
els.save.addEventListener("click", saveCurrent);
els.download.addEventListener("click", () => {
  if (currentStory) downloadText(currentStory.title, currentStory.plain);
});
els.copy.addEventListener("click", async () => {
  if (!currentStory) return;
  const text = `${currentStory.title}\n\n${currentStory.plain}`;
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied to clipboard");
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    toast(ok ? "Copied to clipboard" : "Could not copy");
  }
});

els.shareX.addEventListener("click", () => {
  if (currentStory) toast("Opening X…");
});
els.shareFb.addEventListener("click", () => {
  if (currentStory) toast("Opening Facebook…");
});
els.shareTelegram.addEventListener("click", () => {
  if (currentStory) toast("Opening Telegram…");
});
els.shareSms.addEventListener("click", () => {
  if (currentStory) toast("Opening your messages app…");
});
els.shareNative.addEventListener("click", async () => {
  if (!currentStory) return;
  const pageUrl = location.href.split("#")[0];
  try {
    await navigator.share({
      title: currentStory.title,
      text: `${currentStory.plain}\n\n${currentStory.title} — Adults Only Mad Libs`,
      url: pageUrl,
    });
  } catch (err) {
    if (err && err.name !== "AbortError") toast("Sharing was not available");
  }
});

// ---- Boot ----
(async function boot() {
  initFontSize();
  renderSaved();
  try {
    engine = await loadEngine();
    if (!engine.count) throw new Error("The engine reported no stories");
    initStories();
    const seed = randomSeed();
    renderPrompts(engine.pick(seed), seed);
    els.status.textContent = "Ready. Pick a scene and fill the blanks.";
  } catch (err) {
    els.status.textContent = `Could not start the WebAssembly engine: ${err.message}`;
    els.status.classList.add("error");
    els.select.innerHTML = `<option>${STORY_COUNT_FALLBACK} stories unavailable</option>`;
  }
})();
