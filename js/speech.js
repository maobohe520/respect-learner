/* speech.js — 语音层，可整体替换（浏览器内置 ASR/TTS → 云端） */

window.Speech = (function () {
  const synth = window.speechSynthesis || null;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  let cachedVoice = null;
  let unlocked = false;
  let currentToken = 0;
  let recog = null;
  let listening = false;

  const state = { speaking: false };

  function ttsSupported() {
    return !!synth;
  }

  function asrSupported() {
    return !!SR;
  }

  function pickVoice() {
    if (!synth) return null;
    if (cachedVoice) return cachedVoice;
    const voices = synth.getVoices() || [];
    if (!voices.length) return null;
    const zh = voices.filter(function (v) { return /^zh/i.test(v.lang); });
    cachedVoice =
      zh.find(function (v) { return /zh[-_]CN/i.test(v.lang) && /female|女|Xiaoxiao|Tingting|Mei/i.test(v.name); }) ||
      zh.find(function (v) { return /zh[-_]CN/i.test(v.lang); }) ||
      zh[0] || null;
    return cachedVoice;
  }

  if (synth) {
    pickVoice();
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', function () {
        cachedVoice = null;
        pickVoice();
      });
    }
  }

  /* 需要在一次用户手势里调用，解锁 iOS 的音频输出 */
  function unlock() {
    if (unlocked || !synth) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      u.lang = 'zh-CN';
      synth.speak(u);
      unlocked = true;
    } catch (e) { /* 忽略 */ }
  }

  function stopSpeak() {
    state.speaking = false;
    currentToken++;
    if (synth) {
      try { synth.cancel(); } catch (e) { /* 忽略 */ }
    }
  }

  function speak(text, options) {
    const opts = options || {};
    return new Promise(function (resolve) {
      if (!synth || !text) return resolve({ ok: false, reason: 'unsupported' });

      stopSpeak();
      const token = ++currentToken;
      let started = false;
      let settled = false;

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      utter.rate = typeof opts.rate === 'number' ? opts.rate : 1;
      utter.pitch = 1.02;
      const v = pickVoice();
      if (v) utter.voice = v;

      function finish(result) {
        if (settled) return;
        settled = true;
        state.speaking = false;
        resolve(result);
      }

      utter.onstart = function () {
        if (token !== currentToken) return;
        started = true;
        state.speaking = true;
        if (opts.onStart) opts.onStart();
      };

      utter.onend = function () {
        if (token !== currentToken) return finish({ ok: true, cancelled: true });
        finish({ ok: true });
      };

      utter.onerror = function (e) {
        if (token !== currentToken) return finish({ ok: false, cancelled: true });
        finish({ ok: false, reason: (e && e.error) || 'error' });
      };

      try {
        synth.speak(utter);
      } catch (e) {
        return finish({ ok: false, reason: 'exception' });
      }

      // 浏览器自动播放策略会静默吞掉 speak()，没有 start 事件即视为被拦截
      setTimeout(function () {
        if (!settled && !started) {
          try { synth.cancel(); } catch (e) { /* 忽略 */ }
          finish({ ok: false, reason: 'blocked' });
        }
      }, 1800);

      // 兜底：部分浏览器不触发 onend
      setTimeout(function () {
        if (!settled && started) finish({ ok: true, reason: 'timeout' });
      }, Math.max(6000, text.length * 260));
    });
  }

  /* ---------------- 听 ---------------- */

  function stopListen() {
    listening = false;
    if (recog) {
      try { recog.abort(); } catch (e) { /* 忽略 */ }
    }
    recog = null;
  }

  function listen(handlers) {
    const h = handlers || {};
    return new Promise(function (resolve) {
      if (!SR) {
        resolve({ ok: false, reason: 'unsupported' });
        return;
      }

      stopListen();

      let finalText = '';
      let settled = false;

      function done(result) {
        if (settled) return;
        settled = true;
        listening = false;
        resolve(result);
      }

      let r;
      try {
        r = new SR();
      } catch (e) {
        resolve({ ok: false, reason: 'exception' });
        return;
      }

      recog = r;
      r.lang = 'zh-CN';
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 1;

      r.onstart = function () {
        listening = true;
        if (h.onStart) h.onStart();
      };

      r.onresult = function (event) {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const txt = res[0] && res[0].transcript ? res[0].transcript : '';
          if (res.isFinal) finalText += txt;
          else interim += txt;
        }
        if (h.onInterim) h.onInterim(interim || finalText);
      };

      r.onerror = function (e) {
        const code = (e && e.error) || 'error';
        const ignorable = code === 'no-speech' || code === 'aborted';
        done({ ok: false, reason: code, ignored: ignorable });
      };

      r.onend = function () {
        if (finalText.trim()) {
          done({ ok: true, text: finalText.trim() });
        } else {
          done({ ok: false, reason: 'empty' });
        }
      };

      try {
        r.start();
      } catch (e) {
        done({ ok: false, reason: 'exception' });
      }

      // 用户一直不说话时，主动收尾
      setTimeout(function () {
        if (settled) return;
        try { r.stop(); } catch (e) { /* 忽略 */ }
      }, 12000);
    });
  }

  return {
    ttsSupported: ttsSupported,
    asrSupported: asrSupported,
    unlock: unlock,
    speak: speak,
    stopSpeak: stopSpeak,
    listen: listen,
    stopListen: stopListen,
    isSpeaking: function () { return state.speaking; },
    isListening: function () { return listening; }
  };
})();
