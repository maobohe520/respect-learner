/* app.js — 视图切换与会话状态机 */

(function () {
  'use strict';

  const $ = function (sel) { return document.querySelector(sel); };
  const el = function (tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function prefs() { return Store.getSettings(); }

  const S = {
    busy: false,
    listening: false,
    speaking: false,
    lastAiAsked: false,
    filter: 'all',
    detailDay: null,
    editing: false,
    greeted: false
  };

  /* =========================== 基础渲染 =========================== */

  function fmtCN(day) {
    const p = String(day).split('-');
    return Number(p[1]) + '月' + Number(p[2]) + '日';
  }

  function weekday(day) {
    const d = new Date(day + 'T12:00:00');
    return '周' + '日一二三四五六'[d.getDay()];
  }

  function setStatus(text, live) {
    const n = $('#dockStatus');
    n.textContent = text || '';
    n.classList.toggle('is-live', !!live);
  }

  function setMic(state) {
    $('#btnMic').dataset.state = state;
    const dot = $('#statusDot');
    dot.dataset.state = state === 'speaking' ? 'speaking' : (state === 'listening' ? 'listening' : 'idle');
  }

  function scrollBottom() {
    const s = $('#stream');
    requestAnimationFrame(function () { s.scrollTop = s.scrollHeight; });
  }

  function addMsg(speaker, text, kind) {
    const wrap = el('div', 'msg msg--' + (kind || speaker));
    if (speaker === 'ai') {
      wrap.appendChild(el('span', 'msg__avatar', '伴'));
    }
    wrap.appendChild(el('div', 'bubble', text));
    $('#stream').appendChild(wrap);
    scrollBottom();
    return wrap;
  }

  function showTyping() {
    const wrap = el('div', 'msg msg--ai');
    wrap.id = 'typingRow';
    wrap.appendChild(el('span', 'msg__avatar', '伴'));
    const b = el('div', 'bubble');
    const t = el('div', 'typing');
    t.appendChild(el('i')); t.appendChild(el('i')); t.appendChild(el('i'));
    b.appendChild(t);
    wrap.appendChild(b);
    $('#stream').appendChild(wrap);
    scrollBottom();
  }

  function hideTyping() {
    const t = $('#typingRow');
    if (t) t.remove();
  }

  function toast(msg) {
    const n = $('#toast');
    n.textContent = msg;
    n.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { n.classList.remove('is-on'); }, 2400);
  }

  /* =========================== 开场与对话 =========================== */

  function context() {
    const session = Store.getSession();
    const diaries = Store.listDiaries();
    const today = Store.today();
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const yKey = Store.dayKey(y);
    const yDiary = diaries.find(function (d) { return d.day === yKey; });

    const past = diaries.filter(function (d) { return d.day < today; });
    let daysSince = 0;
    if (past.length) {
      const last = new Date(past[0].day + 'T12:00:00');
      const now = new Date(today + 'T12:00:00');
      daysSince = Math.round((now - last) / 86400000);
    }

    return {
      hasToday: session.messages.length > 0,
      yesterdayMood: yDiary ? yDiary.mood : null,
      daysSince: daysSince,
      hour: new Date().getHours(),
      seed: today + ':' + session.messages.length
    };
  }

  function renderSession() {
    const session = Store.getSession();
    const stream = $('#stream');
    stream.innerHTML = '';

    const lead = el('div', 'stream__lead', fmtCN(session.day) + ' · ' + weekday(session.day));
    stream.appendChild(lead);

    session.messages.slice(-40).forEach(function (m) {
      addMsg(m.speaker, m.text, m.speaker === 'ai' ? 'ai' : 'user');
    });

    const last = session.messages[session.messages.length - 1];
    S.lastAiAsked = !!(last && last.speaker === 'ai' && /[？?]/.test(last.text));
    scrollBottom();
  }

  function isFarewell(text) {
    return /^(不聊了|先这样|先这么着|拜拜|再见|我睡了|睡了|不说了|回头聊|下次聊|走了)/.test(String(text).trim());
  }

  function memoryLines() {
    return Store.listDiaries().slice(0, 3).map(function (d) {
      return fmtCN(d.day) + '：' + String(d.text).slice(0, 120);
    });
  }

  let diarySeq = 0;

  async function refreshDiary() {
    const session = Store.getSession();
    if (!session.messages.some(function (m) { return m.speaker === 'user'; })) return;

    const seq = ++diarySeq;
    const draft = await Brain.composeDiary(session.messages, session.day, { settings: prefs() });
    if (!draft || seq !== diarySeq) return;

    Store.upsertDiary({
      day: session.day,
      text: draft.text,
      mood: draft.mood,
      events: draft.events,
      manual: false,
      updatedAt: Date.now()
    });
  }

  async function speakThenListen(text) {
    if (!prefs().voice || !Speech.ttsSupported()) {
      setMic('idle');
      setStatus('我在听', true);
      beginListening();
      return;
    }

    setMic('speaking');
    setStatus('小伴在说…');
    const res = await Speech.speak(text, { rate: Number(prefs().rate) || 1 });

    if (res.ok) {
      setMic('idle');
      beginListening();
      return;
    }

    setMic('idle');
    if (res.reason === 'blocked') {
      setStatus('轻触麦克风，我在听');
    } else {
      beginListening();
    }
  }

  async function beginListening() {
    if (S.busy || S.listening) return;
    if (!Speech.asrSupported()) {
      setStatus('这个浏览器听不见语音，用打字吧');
      openComposer();
      return;
    }
    if (document.querySelector('.sheet.is-open')) return;

    S.listening = true;
    setMic('listening');
    setStatus('我在听…', true);

    const res = await Speech.listen({
      onInterim: function (t) {
        if (t) setStatus(t.slice(-18), true);
      }
    });

    S.listening = false;
    setMic('idle');

    if (res.ok) {
      handleUser(res.text);
      return;
    }

    if (res.reason === 'not-allowed' || res.reason === 'service-not-allowed') {
      setStatus('麦克风没打开，用打字吧');
      openComposer();
      return;
    }

    setStatus('我在听，慢慢说');
  }

  async function handleUser(text) {
    if (!text) return;
    S.busy = true;

    const history = Store.getSession().messages.slice(-12);

    addMsg('user', text);
    Store.pushMessage('user', text);

    showTyping();
    setStatus('让我想想…');

    const farewell = isFarewell(text);
    const r = await Brain.reply(text, {
      history: history,
      lastAiAsked: S.lastAiAsked,
      settings: prefs(),
      memory: memoryLines()
    });

    if (r.fallbackReason && !S.warnedFallback) {
      S.warnedFallback = true;
      toast('模型没连上，先用内置回应');
    }

    hideTyping();
    addMsg('ai', r.text, r.mode === 'crisis' ? 'care' : 'ai');
    Store.pushMessage('ai', r.text);

    S.lastAiAsked = /[？?]/.test(r.text);
    S.busy = false;

    refreshDiary();

    if (farewell) {
      setStatus('那先这样，我记下来了');
      setMic('idle');
      return;
    }

    speakThenListen(r.text);
  }

  async function greet() {
    if (S.greeted) return;
    S.greeted = true;

    const text = Brain.opening(context());
    addMsg('ai', text, 'ai');
    Store.pushMessage('ai', text);
    S.lastAiAsked = /[？?]/.test(text);
    speakThenListen(text);
  }

  /* =========================== 打字 =========================== */

  function openComposer() {
    $('#composer').hidden = false;
    const input = $('#composerInput');
    input.focus();
  }

  function closeComposer() {
    $('#composer').hidden = true;
    $('#composerInput').blur();
  }

  /* =========================== 抽屉 =========================== */

  function openSheet(id) {
    Speech.stopListen();
    S.listening = false;
    setMic('idle');
    const n = document.getElementById(id);
    n.classList.add('is-open');
    n.setAttribute('aria-hidden', 'false');
  }

  function closeSheet(id) {
    const n = document.getElementById(id);
    n.classList.remove('is-open');
    n.setAttribute('aria-hidden', 'true');
    if (id === 'sheetDiary') renderDiaryList();
  }

  /* =========================== 日记列表 =========================== */

  function moodLabel(m) {
    return m === 'up' ? '有点开心' : (m === 'down' ? '有点沉' : '平平的');
  }

  function renderDiaryList() {
    const list = Store.listDiaries();
    const box = $('#diaryList');
    box.innerHTML = '';

    const filtered = S.filter === 'all' ? list : list.filter(function (d) { return d.mood === S.filter; });
    $('#diaryCount').textContent = list.length + ' 篇';

    if (!filtered.length) {
      const empty = el('div', 'empty');
      empty.appendChild(el('strong', null, list.length ? '这天没有日记' : '还没有日记'));
      empty.appendChild(document.createTextNode(list.length
        ? '换个情绪看看。'
        : '聊过天之后，这里会自己长出第一篇。'));
      box.appendChild(empty);
      return;
    }

    filtered.forEach(function (d, i) {
      const item = el('button', 'diary-item');
      item.type = 'button';
      item.style.animationDelay = Math.min(i * 40, 240) + 'ms';

      const date = el('div', 'diary-item__date');
      date.appendChild(el('span', 'diary-item__day', String(Number(d.day.slice(8)))));
      date.appendChild(el('span', 'diary-item__month', fmtCN(d.day)));
      item.appendChild(date);

      const body = el('div', 'diary-item__body');
      body.appendChild(el('div', 'diary-item__snippet', d.text));

      const foot = el('div', 'diary-item__foot');
      const dot = el('span', 'mood-dot mood-dot--' + d.mood);
      foot.appendChild(dot);
      foot.appendChild(el('span', null, moodLabel(d.mood)));
      if (d.manual) foot.appendChild(el('span', null, '· 手写锁定'));
      body.appendChild(foot);
      item.appendChild(body);

      item.addEventListener('click', function () { openDetail(d.day); });
      box.appendChild(item);
    });
  }

  /* =========================== 日记详情 =========================== */

  function openDetail(day) {
    const d = Store.getDiary(day);
    if (!d) return;
    S.detailDay = day;
    S.editing = false;

    $('#detailTitle').textContent = fmtCN(day);
    $('#detailDate').textContent = fmtCN(day) + ' · ' + weekday(day);
    $('#detailMood').textContent = moodLabel(d.mood);
    $('#detailText').textContent = d.text;

    const ev = $('#detailEvents');
    ev.innerHTML = '';
    (d.events || []).forEach(function (e) { ev.appendChild(el('span', 'event-tag', e)); });

    $('#detailFoot').textContent = d.manual ? '你手写过的一篇，小伴不会改。' : '小伴归纳的 · 更新于 ' +
      new Date(d.updatedAt || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

    $('#detailPaper').hidden = false;
    $('#detailEdit').hidden = true;
    $('#btnEditDiary').textContent = '编辑';
    $('#btnEditDiary').hidden = false;

    openSheet('sheetDetail');
  }

  function startEdit() {
    const d = Store.getDiary(S.detailDay);
    if (!d) return;
    S.editing = true;
    $('#detailInput').value = d.text;
    $('#detailPaper').hidden = true;
    $('#detailEdit').hidden = false;
    $('#btnEditDiary').hidden = true;
    $('#detailInput').focus();
  }

  function saveEdit() {
    const text = $('#detailInput').value.trim();
    if (!text) { toast('空白的日记就不存了'); return; }
    Store.saveDiaryManually(S.detailDay, text);
    toast('存好了，这篇锁上了');
    openDetail(S.detailDay);
    renderDiaryList();
  }

  /* =========================== 设置 =========================== */

  function bindSettings() {
    const s = Store.getSettings();

    $('#setAutoOpen').checked = !!s.autoOpen;
    $('#setVoice').checked = !!s.voice;
    $('#setRate').value = Number(s.rate) || 1;
    $('#setApiBase').value = s.apiBase || '';
    $('#setApiKey').value = s.apiKey || '';
    $('#setModel').value = s.model || '';
    $('#rateLabel').textContent = rateText(s.rate);

    $('#setAutoOpen').addEventListener('change', function (e) {
      Store.saveSettings({ autoOpen: e.target.checked });
      toast(e.target.checked ? '下次打开我先开口' : '下次你先开口');
    });

    $('#setVoice').addEventListener('change', function (e) {
      Store.saveSettings({ voice: e.target.checked });
      if (!e.target.checked) Speech.stopSpeak();
    });

    $('#setRate').addEventListener('input', function (e) {
      const v = Number(e.target.value);
      $('#rateLabel').textContent = rateText(v);
      Store.saveSettings({ rate: v });
    });

    $('#setApiBase').addEventListener('change', function (e) {
      Store.saveSettings({ apiBase: e.target.value.trim() });
      modelStatus();
    });
    $('#setApiKey').addEventListener('change', function (e) {
      const v = e.target.value.trim();
      Store.saveSettings({ apiKey: v });
      modelStatus();
      if (v.length > 20) testModel();
    });
    $('#setModel').addEventListener('change', function (e) {
      Store.saveSettings({ model: e.target.value.trim() });
      modelStatus();
    });

    $('#btnTestModel').addEventListener('click', testModel);
    modelStatus();
  }

  function modelStatus(text) {
    const s = Store.getSettings();
    const n = $('#modelStatus');
    if (text) { n.textContent = text; return; }
    if (!s.apiKey) {
      n.textContent = '当前：内置引擎 · 粘上 Key 就能换';
      return;
    }
    n.textContent = Brain.llmReady(s)
      ? '当前：大模型 · ' + (s.model || 'deepseek-chat')
      : '当前：还缺 API 地址';
  }

  async function testModel() {
    const s = Store.getSettings();
    if (!Brain.llmReady(s)) {
      modelStatus('还差 API Base 或 Key，先按内置引擎跑');
      return;
    }
    const btn = $('#btnTestModel');
    btn.disabled = true;
    modelStatus('测试中…');
    try {
      await Brain.ping(s);
      modelStatus('连接正常，已经在用大模型了');
    } catch (e) {
      modelStatus('没通：' + ((e && e.message) || '检查地址、Key 或跨域限制'));
    } finally {
      btn.disabled = false;
    }
  }

  function rateText(v) {
    const n = Number(v) || 1;
    if (n < 0.9) return '慢一点';
    if (n > 1.1) return '快一点';
    return '正常';
  }

  function exportData() {
    const payload = Store.exportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '小伴备份-' + Store.today() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('备份导出好了');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const payload = JSON.parse(String(reader.result));
        const r = Store.importPayload(payload);
        toast('导入完成：新增 ' + r.added + ' 篇，保留 ' + r.kept + ' 篇');
        renderDiaryList();
      } catch (e) {
        toast('导入失败：' + (e.message || '文件读不了'));
      }
    };
    reader.onerror = function () { toast('文件读不了'); };
    reader.readAsText(file);
  }

  /* =========================== 事件绑定 =========================== */

  function bind() {
    // 首次触摸解锁音频（iOS 需要手势）
    document.addEventListener('pointerdown', function once() {
      Speech.unlock();
      document.removeEventListener('pointerdown', once);
    }, { once: true });

    $('#btnMic').addEventListener('click', function () {
      Speech.unlock();

      if (S.speaking) {
        Speech.stopSpeak();
        S.speaking = false;
        setMic('idle');
        beginListening();
        return;
      }

      if (S.listening) {
        Speech.stopListen();
        S.listening = false;
        setMic('idle');
        setStatus('停下了');
        return;
      }

      if (S.busy) return;
      closeComposer();
      beginListening();
    });

    $('#btnStop').addEventListener('click', function () {
      Speech.stopSpeak();
      Speech.stopListen();
      S.speaking = false;
      S.listening = false;
      setMic('idle');
      setStatus('停下了');
    });

    $('#btnTypeToggle').addEventListener('click', function () {
      const c = $('#composer');
      if (c.hidden) { Speech.stopListen(); S.listening = false; openComposer(); }
      else closeComposer();
    });

    $('#composer').addEventListener('submit', function (e) {
      e.preventDefault();
      const input = $('#composerInput');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.blur();
      closeComposer();
      Speech.stopSpeak();
      handleUser(text);
    });

    $('#btnOpenDiary').addEventListener('click', function () {
      renderDiaryList();
      openSheet('sheetDiary');
    });
    $('#btnOpenSettings').addEventListener('click', function () { openSheet('sheetSettings'); });

    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-close');
        closeSheet(id);
        if (id === 'sheetDiary') setTimeout(resumeAfterSheet, 380);
      });
    });

    $('#moodFilter').addEventListener('click', function (e) {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      S.filter = chip.dataset.mood;
      document.querySelectorAll('#moodFilter .chip').forEach(function (c) {
        c.classList.toggle('is-on', c === chip);
      });
      renderDiaryList();
    });

    $('#btnEditDiary').addEventListener('click', function () {
      if (S.editing) saveEdit(); else startEdit();
    });
    $('#btnCancelEdit').addEventListener('click', function () {
      S.editing = false;
      openDetail(S.detailDay);
    });
    $('#btnSaveEdit').addEventListener('click', function () {
      S.editing = false;
      saveEdit();
    });

    $('#btnExport').addEventListener('click', exportData);
    $('#btnImport').addEventListener('click', function () { $('#importFile').click(); });
    $('#importFile').addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (f) importData(f);
      e.target.value = '';
    });

    // 朗读状态跟随
    setInterval(function () {
      const speaking = Speech.isSpeaking();
      if (speaking !== S.speaking) {
        S.speaking = speaking;
        if (speaking) {
          setMic('speaking');
          setStatus('小伴在说…');
          $('#btnStop').hidden = false;
        } else {
          $('#btnStop').hidden = true;
        }
      }
    }, 220);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        Speech.stopSpeak();
        Speech.stopListen();
        S.speaking = false;
        S.listening = false;
        setMic('idle');
        refreshDiary();
      }
    });

    window.addEventListener('pagehide', refreshDiary);
  }

  function resumeAfterSheet() {
    // 从日记返回后，不主动重开麦克风，避免突然出声
    setStatus('我在听，点一下开始');
  }

  /* =========================== 启动 =========================== */

  function boot() {
    $('#brandMeta').textContent = fmtCN(Store.today()) + ' · ' + weekday(Store.today());

    renderSession();
    bind();
    bindSettings();

    // 刚刷新过就不用再喊一遍
    const session = Store.getSession();
    const last = session.messages[session.messages.length - 1];
    const fresh = last && (Date.now() - (last.ts || 0) < 90000);

    if (Store.getSettings().autoOpen && !fresh) {
      setTimeout(greet, 320);
    } else if (session.messages.length) {
      setStatus('我在听，点一下开始');
    } else {
      setStatus('轻触麦克风，我在听');
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* 离线能力可选 */ });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
