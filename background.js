const DICT_URL = "https://dict.youdao.com/jsonapi";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "collect-word",
      title: "翻译所选单词",
      contexts: ["selection"],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "collect-word") return;
  await handleSelection(info.selectionText || "", info.pageUrl || "", tab);
});

function cleanSelection(raw) {
  return raw
    .replace(/[^\w\s'\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemCandidates(word) {
  const lower = word.toLowerCase();
  const out = [lower];
  const add = (w) => {
    if (w && w.length > 2 && !out.includes(w)) out.push(w);
  };
  if (lower.endsWith("ies")) add(lower.slice(0, -3) + "y");
  if (lower.endsWith("ing")) {
    add(lower.slice(0, -3));
    add(lower.slice(0, -3) + "e");
    const base = lower.slice(0, -3);
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2])
      add(base.slice(0, -1));
  }
  if (lower.endsWith("ed")) {
    add(lower.slice(0, -2));
    add(lower.slice(0, -1));
    const base = lower.slice(0, -2);
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2])
      add(base.slice(0, -1));
  }
  if (lower.endsWith("er")) add(lower.slice(0, -2));
  if (lower.endsWith("est")) add(lower.slice(0, -3));
  if (lower.endsWith("es")) add(lower.slice(0, -2));
  if (lower.endsWith("s") && !lower.endsWith("ss")) add(lower.slice(0, -1));
  return out;
}

function openDictDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("ywc-dict", 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains("entries")) {
        db.deleteObjectStore("entries");
      }
      db.createObjectStore("entries", { keyPath: "w" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function countEntries(db) {
  return new Promise((resolve, reject) => {
    const req = db.transaction("entries", "readonly").objectStore("entries").count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dictGet(db, key) {
  return new Promise((resolve, reject) => {
    const req = db.transaction("entries", "readonly").objectStore("entries").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

let building = null;

function ensureDict() {
  if (building) return building;
  building = (async () => {
    const db = await openDictDb();
    const { dictBuild = {} } = await chrome.storage.local.get("dictBuild");
    const cnt = await countEntries(db);
    const schemaOk = (dictBuild.schema || 0) >= 2;
    const total = dictBuild.total || 0;

    if (schemaOk && cnt > 0 && total > 0 && (dictBuild.done || 0) >= total) {
      return db;
    }

    let idx = schemaOk ? Math.min(dictBuild.done || 0, total) : 0;
    if (cnt === 0) idx = 0;

    const resp = await fetch(chrome.runtime.getURL("dict.tsv"));
    const lines = (await resp.text()).split("\n");
    if (idx > lines.length) idx = 0;
    const progress = { schema: 2, done: idx, total: lines.length };

    notify(
      "正在构建本地离线词库",
      idx === 0
        ? "首次使用需约 1-2 分钟,完成后离线可用"
        : `继续构建本地词库 (${idx}/${lines.length})`
    );

    while (idx < lines.length) {
      const end = Math.min(idx + 10000, lines.length);
      const tx = db.transaction("entries", "readwrite");
      const store = tx.objectStore("entries");
      for (let j = idx; j < end; j++) {
        const line = lines[j];
        const t1 = line.indexOf("\t");
        if (t1 < 0) continue;
        const t2 = line.indexOf("\t", t1 + 1);
        if (t2 < 0) continue;
        store.put({
          w: line.slice(0, t1).toLowerCase(),
          us: line.slice(t1 + 1, t2),
          m: line.slice(t2 + 1),
        });
      }
      await txDone(tx);
      idx = end;
      progress.done = idx;
      await chrome.storage.local.set({ dictBuild: progress });
    }
    notify("本地词库就绪", "离线翻译已可用");
    return db;
  })();
  return building;
}

async function localLookup(word) {
  const db = await ensureDict();
  const keys = word.includes(" ") ? [word.toLowerCase()] : stemCandidates(word);
  for (const key of keys) {
    const hit = await dictGet(db, key);
    if (hit) return { meaning: hit.m, usphone: hit.us };
  }
  return null;
}

async function onlineLookup(word) {
  try {
    const resp = await fetch(
      `${DICT_URL}?q=${encodeURIComponent(word)}&le=en`,
      { headers: { Accept: "application/json" } }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const wordEntry = (data?.ec?.word || [])[0];
    if (!wordEntry) return null;
    const trs = wordEntry.trs || [];
    let meaning = trs
      .map((t) =>
        (t?.tr || [])
          .map((x) => x?.l?.i?.join(", "))
          .filter(Boolean)
          .join("; ")
      )
      .filter(Boolean)
      .join("; ");
    if (!meaning) return null;
    return {
      meaning,
      usphone: wordEntry.usphone || wordEntry.ukphone || "",
    };
  } catch (e) {
    return null;
  }
}

async function handleSelection(raw, source, tab) {
  const text = cleanSelection(raw);
  if (!text) return;

  const candidates = [...new Set([text, ...text.split(" ")])];
  const { settings = {} } = await chrome.storage.local.get("settings");
  const dictMode = settings.dict || "auto";
  const allowOnline = settings.online !== false && dictMode !== "local";
  const allowLocal = dictMode !== "online";
  let entry = null;

  if (allowOnline) {
    for (const cand of candidates) {
      const res = await onlineLookup(cand);
      if (res) {
        entry = { word: cand, ...res, src: "online" };
        break;
      }
    }
  }

  if (!entry && allowLocal) {
    for (const cand of candidates) {
      const res = await localLookup(cand);
      if (res) {
        entry = { word: cand, ...res, src: "local" };
        break;
      }
    }
  }

  if (!entry) {
    entry = { word: text, meaning: "未找到释义", usphone: "", src: "" };
  }

  const { words = {} } = await chrome.storage.local.get("words");
  entry.already = (words[dateKey(new Date())] || []).some(
    (x) => x.w === entry.word
  );

  const shown = await sendPanel(tab.id, { type: "show-panel", entry, source });
  if (shown) {
    speakOnPage(tab.id, entry.word);
  } else {
    notify("无法显示翻译面板", "请在有权限的普通网页上使用");
  }
}

function speakFn(word, voiceName) {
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
  const pickVoice = (voices, pref) => {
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
  };

  if ("speechSynthesis" in window) {
    speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(word);
    utter.lang = "en-US";
    const voice = pickVoice(speechSynthesis.getVoices(), voiceName);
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

async function speakOnPage(tabId, word) {
  try {
    const { settings = {} } = await chrome.storage.local.get("settings");
    await chrome.scripting.executeScript({
      target: { tabId },
      func: speakFn,
      args: [word, settings.voice || ""],
      userGesture: true,
    });
  } catch (e) {}
}

async function sendPanel(tabId, payload) {
  try {
    await chrome.tabs.sendMessage(tabId, payload);
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content-panel.js"],
      });
      await chrome.tabs.sendMessage(tabId, payload);
      return true;
    } catch {
      return false;
    }
  }
}

async function saveWord(entry, source) {
  const key = dateKey(new Date());
  const { words = {} } = await chrome.storage.local.get("words");
  const list = words[key] || [];

  if (list.some((x) => x.w === entry.word)) return "duplicate";

  list.unshift({
    w: entry.word,
    m: entry.meaning,
    us: entry.usphone || "",
    s: source,
    t: Date.now(),
  });
  words[key] = list;
  await chrome.storage.local.set({ words });
  updateBadge(words);
  notify("已保存到今日单词本", `${entry.word}：${entry.meaning.slice(0, 60)}`);
  return "saved";
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "save-word") {
    saveWord(msg.entry, msg.source || "").then(sendResponse);
    return true;
  }
});

function updateBadge(words) {
  const count = (words[dateKey(new Date())] || []).length;
  chrome.action.setBadgeBackgroundColor({ color: "#2563EB" });
  chrome.action.setBadgeText({ text: count ? String(count) : "" });
}

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/icon128.png"),
    title,
    message,
  });
}

function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
