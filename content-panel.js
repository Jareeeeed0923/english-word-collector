(() => {
  const PANEL_CLS = "ywc-panel";
  let panelEl = null;

  const style = document.createElement("style");
  style.textContent = `
    .ywc-panel {
      position: fixed;
      z-index: 2147483647;
      background: #fff;
      color: #1e293b;
      border: 1px solid #dbe3ee;
      border-radius: 12px;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
      padding: 14px 16px;
      font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px;
      max-width: 320px;
      min-width: 220px;
      word-break: break-word;
      box-sizing: border-box;
    }
    .ywc-panel * { box-sizing: border-box; }
    .ywc-head { display: flex; align-items: baseline; gap: 8px; }
    .ywc-word { font-size: 17px; font-weight: 700; color: #1e3a8a; }
    .ywc-phonetic { font-size: 12px; color: #94a3b8; }
    .ywc-meaning { margin-top: 6px; line-height: 1.5; }
    .ywc-src { margin-top: 4px; font-size: 11px; color: #94a3b8; }
    .ywc-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
    .ywc-btn {
      border: 1px solid #dbe3ee;
      background: #f8fafc;
      color: #334155;
      border-radius: 8px;
      padding: 5px 12px;
      font-size: 12px;
      cursor: pointer;
    }
    .ywc-btn:hover { background: #eff6ff; }
    .ywc-save { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 600; }
    .ywc-save:hover { background: #1d4ed8; }
    .ywc-btn:disabled { opacity: 0.6; cursor: default; }
    .ywc-sound { padding: 2px 6px; }
  `;
  (document.head || document.documentElement).appendChild(style);

  function closePanel() {
    if (panelEl) {
      panelEl.remove();
      panelEl = null;
    }
  }

  function anchorRect() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      return sel.getRangeAt(0).getBoundingClientRect();
    }
    return null;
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

  function onlineAudio(word) {
    const audio = new Audio(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`
    );
    audio.play().catch(() => {});
  }

  function speakWord(word, voiceName) {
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
        onlineAudio(word);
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
    onlineAudio(word);
  }

  function warmVoices() {
    if ("speechSynthesis" in window) {
      speechSynthesis.getVoices();
      speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
    }
  }

  warmVoices();

  function buildPanel(entry, source) {
    closePanel();

    const panel = document.createElement("div");
    panel.className = PANEL_CLS;
    panel.innerHTML = `
      <div class="ywc-head">
        <span class="ywc-word"></span>
        <span class="ywc-phonetic"></span>
        <button class="ywc-btn ywc-sound" title="发音">🔊</button>
      </div>
      <div class="ywc-meaning"></div>
      <div class="ywc-src"></div>
      <div class="ywc-actions">
        <button class="ywc-btn ywc-save">保存到今日单词本</button>
        <button class="ywc-btn ywc-close">关闭</button>
      </div>
    `;

    panel.querySelector(".ywc-word").textContent = entry.word;
    panel.querySelector(".ywc-phonetic").textContent = entry.us
      ? `/${entry.us}/`
      : "";
    panel.querySelector(".ywc-meaning").textContent = entry.meaning;

    const srcEl = panel.querySelector(".ywc-src");
    if (entry.src === "local") {
      srcEl.textContent = "本地词库";
    } else if (entry.src === "online") {
      srcEl.textContent = "有道网络";
    } else {
      srcEl.textContent = "未命中,可在弹窗中开启联网补查";
    }

    const saveBtn = panel.querySelector(".ywc-save");
    if (entry.already) {
      saveBtn.disabled = true;
      saveBtn.textContent = "已在今日单词本";
    }

    panel.querySelector(".ywc-sound").addEventListener("click", async () => {
      const { settings = {} } = await chrome.storage.local.get("settings");
      speakWord(entry.word, settings.voice || "");
    });

    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "保存中…";
      try {
        const res = await chrome.runtime.sendMessage({
          type: "save-word",
          entry,
          source,
        });
        saveBtn.textContent =
          res && res.status === "duplicate" ? "已在今日单词本" : "已保存 ✓";
      } catch {
        saveBtn.textContent = "保存失败";
        saveBtn.disabled = false;
      }
      setTimeout(closePanel, 1300);
    });

    panel.querySelector(".ywc-close").addEventListener("click", closePanel);
    document.body.appendChild(panel);

    panel.style.visibility = "hidden";
    const pw = panel.offsetWidth;
    const ph = panel.offsetHeight;
    const rect = anchorRect();
    const x = rect ? rect.left : window.innerWidth / 2;
    let y = rect ? rect.bottom + 8 : window.innerHeight / 2;
    if (y + ph > window.innerHeight - 8) {
      y = (rect ? rect.top : y) - ph - 8;
    }
    if (y < 8) y = 8;
    panel.style.left = Math.max(8, Math.min(x, window.innerWidth - pw - 8)) + "px";
    panel.style.top = y + "px";
    panel.style.visibility = "visible";
    panelEl = panel;
  }

  document.addEventListener("mousedown", (e) => {
    if (panelEl && !panelEl.contains(e.target)) closePanel();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePanel();
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "show-panel") {
      buildPanel(msg.entry, msg.source || "");
    }
  });
})();
