const $ = (sel) => document.querySelector(sel);

const state = {
  viewDate: todayKey(),
  mode: "list",
  flashIdx: 0,
  flashFront: "word",
  flashed: false,
};

const el = {
  dateLabel: $("#dateLabel"),
  prevDay: $("#prevDay"),
  nextDay: $("#nextDay"),
  todayBtn: $("#todayBtn"),
  tabList: $("#tabList"),
  tabFlash: $("#tabFlash"),
  listSection: $("#listSection"),
  flashSection: $("#flashSection"),
  countInfo: $("#countInfo"),
  exportBtn: $("#exportBtn"),
  wordList: $("#wordList"),
  listEmpty: $("#listEmpty"),
  modeWord: $("#modeWord"),
  modeMeaning: $("#modeMeaning"),
  flashProgress: $("#flashProgress"),
  flashCard: $("#flashCard"),
  flashFront: $(".front"),
  flashBack: $(".back"),
  flashPrev: $("#flashPrev"),
  flashNext: $("#flashNext"),
  flashRestart: $("#flashRestart"),
  flashEmpty: $("#flashEmpty"),
  onlineToggle: $("#onlineToggle"),
  voiceSelect: $("#voiceSelect"),
  dictSelect: $("#dictSelect"),
};

async function loadWords() {
  const { words = {} } = await chrome.storage.local.get("words");
  return words;
}

function sortedDates(words) {
  return Object.keys(words).sort().reverse();
}

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const GOOD_VOICES = [
  "Google US English",
  "Microsoft Aria Online (Natural)",
  "Microsoft Ana Online (Natural)",
  "Microsoft Guy Online (Natural)",
  "Samantha",
  "Allison",
  "Ava",
  "Susan",
  "Alex",
];
const BAD_VOICES = [
  "Zarvox", "Bells", "Cellos", "Trinoids", "Whisper", "Bahh", "Boing",
  "Bubbles", "Jester", "Organ", "Superstar", "Albert", "Bad News",
  "Good News", "Grandma", "Grandpa", "Kathy", "Pipe Organ", "Reed",
  "Rocko", "Shelly", "Tessa", "Wobble", "Eddy (English (US))",
];

function pickVoice(voices, pref) {
  const en = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
  if (pref) {
    const exact = en.find((v) => v.name === pref);
    if (exact) return exact;
  }
  const natural = en.filter((v) => !BAD_VOICES.includes(v.name));
  for (const name of GOOD_VOICES) {
    const hit = natural.find((v) => v.name === name);
    if (hit) return hit;
  }
  return (
    natural.find((v) => v.lang.toLowerCase() === "en-us") ||
    en[0] ||
    null
  );
}

let voicePref = "";

function playSound(word) {
  if ("speechSynthesis" in window) {
    speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(word);
    utter.lang = "en-US";
    const voice = pickVoice(speechSynthesis.getVoices(), voicePref);
    if (voice) utter.voice = voice;
    utter.rate = 0.95;

    let started = false;
    const fallback = () => {
      if (started) return;
      started = true;
      const audio = new Audio(
        `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`
      );
      audio.play().catch(() => {});
    };
    utter.onstart = () => {
      started = true;
    };
    utter.onend = () => {
      started = true;
    };
    utter.onerror = () => fallback();
    try {
      speechSynthesis.speak(utter);
    } catch (e) {
      fallback();
      return;
    }
    setTimeout(fallback, 2500);
    return;
  }
  const audio = new Audio(
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`
  );
  audio.play().catch(() => {});
}

async function render() {
  const words = await loadWords();
  const list = words[state.viewDate] || [];
  el.dateLabel.textContent = state.viewDate;
  el.dateLabel.classList.toggle("future", state.viewDate > todayKey());
  renderList(list);
  renderFlash(list);
  updateBadge(words);
}

function updateBadge(words) {
  const count = (words[todayKey()] || []).length;
  chrome.action.setBadgeBackgroundColor({ color: "#2563EB" });
  chrome.action.setBadgeText({ text: count ? String(count) : "" });
}

function renderList(list) {
  el.countInfo.textContent = `共 ${list.length} 个单词`;
  el.exportBtn.disabled = list.length === 0;
  el.wordList.innerHTML = "";
  el.listEmpty.classList.toggle("hidden", list.length > 0);
  el.wordList.classList.toggle("hidden", list.length === 0);

  for (const item of list) {
    const li = document.createElement("li");
    li.className = "word-item";

    const phonetic = item.us
      ? `<span class="word-phonetic">/${escapeHtml(item.us)}/</span>`
      : "";
    const source = item.s
      ? `<a class="word-source" href="${escapeHtml(item.s)}" target="_blank" title="${escapeHtml(item.s)}">来自 ${escapeHtml(hostOf(item.s))}</a>`
      : "";

    li.innerHTML = `
      <div class="word-main">
        <div class="word-head">
          <span class="word-name">${escapeHtml(item.w)}</span>
          ${phonetic}
        </div>
        <div class="word-meaning">${escapeHtml(item.m)}</div>
        ${source}
      </div>
      <button class="icon-btn sound" title="发音">🔊</button>
      <button class="icon-btn del" title="删除">✕</button>
    `;

    li.querySelector(".sound").addEventListener("click", () =>
      playSound(item.w)
    );
    li.querySelector(".del").addEventListener("click", async () => {
      await removeWord(state.viewDate, item.w);
      render();
    });
    el.wordList.appendChild(li);
  }
}

async function removeWord(date, word) {
  const { words = {} } = await chrome.storage.local.get("words");
  words[date] = (words[date] || []).filter((x) => x.w !== word);
  if (!words[date].length) delete words[date];
  await chrome.storage.local.set({ words });
}

function renderFlash(list) {
  const total = list.length;
  el.flashEmpty.classList.toggle("hidden", total > 0);
  el.flashCard.classList.toggle("hidden", total === 0);
  el.flashPrev.classList.toggle("hidden", total === 0);
  el.flashNext.classList.toggle("hidden", total === 0);
  el.flashRestart.classList.add("hidden");
  if (!total) {
    el.flashProgress.textContent = "";
    el.flashFront.innerHTML = "";
    el.flashBack.innerHTML = "";
    state.flashIdx = 0;
    return;
  }

  if (state.flashIdx >= total) {
    el.flashProgress.textContent = "全部完成！";
    el.flashFront.innerHTML = `<div style="font-size:18px">🎉 本日单词已全部复习</div>`;
    el.flashBack.innerHTML = "";
    el.flashCard.classList.remove("flipped");
    el.flashNext.classList.add("hidden");
    el.flashRestart.classList.remove("hidden");
    return;
  }

  const item = list[state.flashIdx];
  el.flashProgress.textContent = `${state.flashIdx + 1} / ${total}`;
  el.flashCard.classList.remove("flipped");
  state.flashed = false;

  const wordFace = `
    <div class="face-word">${escapeHtml(item.w)}</div>
    ${item.us ? `<div class="face-phonetic">/${escapeHtml(item.us)}/</div>` : ""}
  `;
  const meaningFace = `<div class="face-meaning">${escapeHtml(item.m)}</div>`;

  if (state.flashFront === "word") {
    el.flashFront.innerHTML = wordFace;
    el.flashBack.innerHTML = meaningFace;
  } else {
    el.flashFront.innerHTML = meaningFace;
    el.flashBack.innerHTML = wordFace;
  }
}

function switchMode(mode) {
  const section = mode === "list" ? el.listSection : el.flashSection;
  el.listSection.classList.toggle("hidden", mode !== "list");
  el.flashSection.classList.toggle("hidden", mode !== "flash");
  el.tabList.classList.toggle("active", mode === "list");
  el.tabFlash.classList.toggle("active", mode === "flash");
  state.mode = mode;
}

el.tabList.addEventListener("click", () => switchMode("list"));
el.tabFlash.addEventListener("click", () => switchMode("flash"));

el.modeWord.addEventListener("click", () => {
  state.flashFront = "word";
  el.modeWord.classList.add("active");
  el.modeMeaning.classList.remove("active");
  state.flashIdx = 0;
  render();
});

el.modeMeaning.addEventListener("click", () => {
  state.flashFront = "meaning";
  el.modeMeaning.classList.add("active");
  el.modeWord.classList.remove("active");
  state.flashIdx = 0;
  render();
});

el.flashCard.addEventListener("click", () => {
  el.flashCard.classList.toggle("flipped");
});

el.flashNext.addEventListener("click", async () => {
  state.flashIdx++;
  render();
});

el.flashPrev.addEventListener("click", async () => {
  state.flashIdx = Math.max(0, state.flashIdx - 1);
  render();
});

el.flashRestart.addEventListener("click", () => {
  state.flashIdx = 0;
  render();
});

el.prevDay.addEventListener("click", () => navigate(-1));
el.nextDay.addEventListener("click", () => navigate(1));
el.todayBtn.addEventListener("click", () => {
  state.viewDate = todayKey();
  render();
});

async function navigate(dir) {
  const words = await loadWords();
  const dates = sortedDates(words);
  const idx = dates.indexOf(state.viewDate);
  const next = idx === -1
    ? dates[dates.length - 1]
    : dates[idx - dir];
  if (next === undefined) return;
  if (dir === 1 && idx === 0) return;
  state.viewDate = next;
  render();
}

el.exportBtn.addEventListener("click", async () => {  const words = await loadWords();
  const list = words[state.viewDate] || [];
  if (!list.length) return;
  const rows = [
    ["日期", "单词", "释义", "来源"],
    ...list.map((x) => [state.viewDate, x.w, x.m, x.s || ""]),
  ];
  const csv = rows
    .map((r) =>
      r
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(",")
    )
    .join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `单词本_${state.viewDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

async function initSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  el.onlineToggle.checked = settings.online !== false;
  voicePref = settings.voice || "";
  el.onlineToggle.addEventListener("change", async () => {
    await saveSettings({ online: el.onlineToggle.checked });
  });

  el.dictSelect.value = settings.dict || "auto";
  el.dictSelect.addEventListener("change", async () => {
    await saveSettings({ dict: el.dictSelect.value });
  });

  const voices = speechSynthesis.getVoices().filter((v) =>
    v.lang && v.lang.toLowerCase().startsWith("en")
  );
  el.voiceSelect.innerHTML =
    '<option value="">自动(推荐)</option>' +
    voices
      .map(
        (v) =>
          `<option value="${v.name.replace(/"/g, "&quot;")}">${v.name} (${v.lang})</option>`
      )
      .join("");
  el.voiceSelect.value = settings.voice || "";
  el.voiceSelect.addEventListener("change", async () => {
    voicePref = el.voiceSelect.value;
    await saveSettings({ voice: voicePref });
  });
}

async function saveSettings(patch) {
  const { settings = {} } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, ...patch } });
}

render();
initSettings();
