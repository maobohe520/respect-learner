/* speech.js — 语音识别与朗读的薄封装，能力不存在时如实上报 */
window.Speech = (function () {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  let active = false;
  let speaking = false;

  function canRecognize() { return !!SR; }
  function canSpeak() { return 'speechSynthesis' in window; }

  function chineseVoice() {
    if (!canSpeak()) return null;
    const vs = window.speechSynthesis.getVoices() || [];
    return vs.find(function (v) { return /zh[-_]CN/i.test(v.lang) && /Xiaoxiao|Yaoyao|Tingting|Mei|Huihui|Google/i.test(v.name); })
      || vs.find(function (v) { return /^zh/i.test(v.lang); })
      || null;
  }

  /* 浏览器要求一次用户手势才允许出声 */
  function unlock() {
    if (!canSpeak()) return;
    try {
      window.speechSynthesis.resume();
      const u = new SpeechSynthesisUtterance('');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function speak(text, opts) {
    opts = opts || {};
    if (!canSpeak() || !text) { if (opts.onend) opts.onend(); return false; }
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(String(text).replace(/\n+/g, '。'));
    const v = chineseVoice();
    if (v) u.voice = v;
    u.lang = 'zh-CN';
    u.rate = opts.rate || 1;
    u.pitch = 1.05;
    speaking = true;
    u.onend = function () { speaking = false; if (opts.onend) opts.onend(); };
    u.onerror = function () { speaking = false; if (opts.onend) opts.onend(); };
    window.speechSynthesis.speak(u);
    return true;
  }

  function stopSpeaking() {
    if (!canSpeak()) return;
    try { window.speechSynthesis.cancel(); } catch (e) {}
    speaking = false;
  }

  function startListening(handlers) {
    handlers = handlers || {};
    if (!SR) { if (handlers.onunsupported) handlers.onunsupported(); return false; }
    stopListening();
    rec = new SR();
    rec.lang = 'zh-CN';
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = function () { active = true; if (handlers.onstart) handlers.onstart(); };
    rec.onresult = function (e) {
      const text = Array.prototype.map.call(e.results, function (r) { return r[0].transcript; }).join('');
      if (handlers.onresult) handlers.onresult(text);
    };
    rec.onerror = function (e) {
      active = false;
      if (handlers.onerror) handlers.onerror(e.error || 'unknown');
    };
    rec.onend = function () {
      active = false;
      if (handlers.onend) handlers.onend();
    };
    try { rec.start(); } catch (e) { if (handlers.onerror) handlers.onerror('start-failed'); }
    return true;
  }

  function stopListening() {
    if (rec) {
      try { rec.onend = null; rec.stop(); } catch (e) {}
      rec = null;
    }
    active = false;
  }

  return {
    canRecognize: canRecognize, canSpeak: canSpeak,
    unlock: unlock, speak: speak, stopSpeaking: stopSpeaking,
    startListening: startListening, stopListening: stopListening,
    isListening: function () { return active; },
    isSpeaking: function () { return speaking; }
  };
})();
