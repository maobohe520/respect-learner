/* app.js — 界面状态与交互流程 */
(function () {
  const $ = function (id) { return document.getElementById(id); };
  let view = 'chat';
  let unlocked = false;
  let busy = false;
  let lastAiAsked = false;
  let lastEmotion = null;
  let lastIntent = null;
  let llmDiaryPending = false;

  /* ---------- 小工具 ---------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 3200);
  }
  function status(msg) { $('statusLine').textContent = msg || ''; }

  function esc(s) {
    return String(s || '').replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function scrollBottom() {
    const list = $('chatList');
    list.scrollTop = list.scrollHeight;
  }

  function addBubble(speaker, text, opts) {
    opts = opts || {};
    const div = document.createElement('div');
    div.className = 'bubble bubble--' + (speaker === 'user' ? 'user' : 'ai') + (opts.crisis ? ' bubble--crisis' : '');
    div.innerHTML = esc(text) + (opts.meta ? '<span class="bubble__meta">' + esc(opts.meta) + '</span>' : '');
    $('chatList').appendChild(div);
    scrollBottom();
  }

  function renderToday() {
    $('chatList').innerHTML = '';
    Store.getMessages().forEach(function (m) {
      addBubble(m.speaker, m.text, { crisis: m.speaker === 'ai' && Brain.isCrisis(m.text) });
    });
  }

  /* ---------- 视图 ---------- */
  function switchView(v) {
    view = v;
    document.querySelectorAll('.view').forEach(function (el) { el.classList.remove('view--active'); });
    $('view-' + v).classList.add('view--active');
    document.querySelectorAll('.navbtn').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.view === v);
    });
    if (v !== 'chat') { Speech.stopListening(); Speech.stopSpeaking(); setMic('idle'); }
    if (v === 'diary') { renderDiaryList(); renderExpenses(); maybeUpgradeTodayDiary(); }
    if (v === 'settings') { fillSettings(); }
  }

  /* ---------- 语音状态 ---------- */
  function setMic(state) {
    const mic = $('btnMic');
    mic.classList.toggle('is-listening', state === 'listening');
    mic.classList.toggle('is-speaking', state === 'speaking');
    $('micLabel').textContent = {
      idle: '轻触说话',
      listening: '我在听',
      speaking: '轻触打断',
      busy: '想一下'
    }[state] || '轻触说话';
  }

  function speakThenListen(text) {
    const s = Store.getSettings();
    if (!s.voice || view !== 'chat') { setMic('idle'); return; }
    setMic('speaking');
    const ok = Speech.speak(text, {
      rate: s.rate,
      onend: function () {
        setMic('idle');
        /* 用户手势解锁过、且没有切走，就自动继续听，不用反复点 */
        if (unlocked && view === 'chat' && !busy) startListening();
      }
    });
    if (!ok) setMic('idle');
  }

  function startListening() {
    if (!Speech.canRecognize()) {
      status('这台浏览器没有语音识别，用打字也行');
      return;
    }
    Speech.startListening({
      onstart: function () { setMic('listening'); status('在听，说完停一下就好'); },
      onresult: function (text) {
        if (text && text.trim()) handleUserText(text.trim());
      },
      onerror: function (err) {
        setMic('idle');
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          status('麦克风权限被拒绝了，可以在浏览器设置里打开，或先打字');
        } else if (err === 'network') {
          status('识别服务连不上，这台设备可能不支持在线识别，先用打字');
        } else if (err !== 'no-speech' && err !== 'aborted') {
          status('没听清，再试一次？');
        }
      },
      onend: function () { if (!busy) setMic('idle'); }
    });
  }

  /* ---------- 对话主流程 ---------- */
  async function handleUserText(text) {
    if (busy || !text) return;
    busy = true;
    Speech.stopListening();
    Speech.stopSpeaking();
    setMic('busy');
    status('');

    Store.addMessage('user', text);
    addBubble('user', text);
    const history = Store.getMessages();

    /* 记账走本地：秒回、准确、不烧模型额度 */
    const expense = Brain.parseExpense(text);
    if (Brain.isExpenseQuery(text) || expense) {
      let reply;
      if (Brain.isExpenseQuery(text)) {
        reply = Brain.summaryReply(Store.expenseSummary());
      } else {
        const item = Store.addExpense(expense);
        reply = Brain.expenseReply(item, Store.expenseSummary());
      }
      Store.addMessage('ai', reply);
      addBubble('ai', reply);
      busy = false;
      setMic('idle');
      refreshLocalDiary();
      renderExpenses();
      speakThenListen(reply);
      return;
    }

    let reply;
    try {
      reply = await Brain.chat({
        settings: Store.getSettings(),
        userText: text,
        history: history,
        diaryContext: Store.recentDiaryContext(3),
        ctx: { lastAiAsked: lastAiAsked, lastEmotion: lastEmotion, lastIntent: lastIntent }
      });
    } catch (e) {
      reply = { text: '我刚刚走神了。你再说一遍？', mode: 'normal', engine: 'local' };
    }

    Store.addMessage('ai', reply.text);
    addBubble('ai', reply.text, {
      crisis: reply.mode === 'crisis',
      meta: reply.engine === 'local' && Store.getSettings().apiKey ? '内置引擎' : ''
    });
    if (reply.error) status('模型暂时没连上，先用内置引擎回你：' + reply.error);

    lastAiAsked = /[？?]/.test(reply.text);
    const a = Brain.analyze(text);
    lastEmotion = a.emotion;
    lastIntent = a.intent;

    refreshLocalDiary();
    busy = false;
    speakThenListen(reply.text);
  }

  /* 每轮都用本地引擎落一篇，防止切后台丢内容 */
  function refreshLocalDiary() {
    const msgs = Store.getMessages();
    const cur = Store.getDiary();
    if (cur && cur.locked) return;
    if (cur && cur.engine === 'llm') return;
    const d = Brain.composeDiaryLocal(msgs, Store.today());
    Store.saveDiary(d);
  }

  /* 打开日记页时，才用模型把今天的日记重写一遍，省调用 */
  async function maybeUpgradeTodayDiary() {
    const s = Store.getSettings();
    if (!Brain.llmReady(s) || llmDiaryPending) return;
    const cur = Store.getDiary();
    const msgs = Store.getMessages();
    const userCount = msgs.filter(function (m) { return m.speaker === 'user'; }).length;
    if (userCount < 2) return;
    if (cur && cur.locked) return;
    if (cur && cur.engine === 'llm' && cur.messageCount === userCount) return;

    llmDiaryPending = true;
    try {
      const d = await Brain.composeDiary({ settings: s, messages: msgs, dateStr: Store.today() });
      d.messageCount = userCount;
      Store.saveDiary(d);
      renderDiaryList();
      if (d.engine === 'llm') toast('今天的日记整理好了');
    } catch (e) {
      /* 静默保留本地版 */
    } finally {
      llmDiaryPending = false;
    }
  }

  /* ---------- 今日开销 ---------- */
  function renderExpenses() {
    const sum = Store.expenseSummary();
    $('expenseTotal').textContent = '¥' + Brain.money(sum.total);
    const box = $('expenseList');
    box.innerHTML = '';
    Store.listExpenses().slice().reverse().forEach(function (e) {
      const row = document.createElement('div');
      row.className = 'expenseitem';
      row.innerHTML =
        '<span class="expenseitem__cat">' + esc(e.category) + '</span>' +
        '<span class="expenseitem__note">' + esc(e.note) + '</span>' +
        '<b class="expenseitem__amt">' + Brain.money(e.amount) + '</b>' +
        '<button class="expenseitem__del" data-ts="' + e.ts + '" type="button" aria-label="删除">×</button>';
      box.appendChild(row);
    });
    box.querySelectorAll('.expenseitem__del').forEach(function (btn) {
      btn.addEventListener('click', function () {
        Store.removeExpense(Number(btn.dataset.ts));
        renderExpenses();
      });
    });
  }

  /* ---------- 日记视图 ---------- */
  const MOOD_LABEL = { up: '轻快', flat: '平常', down: '有点沉' };

  function renderDiaryList() {
    const filter = $('moodFilter').value;
    const list = Store.listDiaries().filter(function (d) { return !filter || d.mood === filter; });
    const box = $('diaryList');
    if (!list.length) {
      box.innerHTML = '<p class="diarynote">还没有日记。回去说几句话，今天这篇就有了。</p>';
      return;
    }
    box.innerHTML = '';
    list.forEach(function (d) {
      const card = document.createElement('div');
      card.className = 'diarycard';
      card.innerHTML =
        '<span class="sticker" aria-hidden="true">' + Brain.stickerFor(d.date) + '</span>' +
        '<div class="diarycard__date">' + esc(d.date) +
        '<span class="moodtag" data-mood="' + esc(d.mood) + '">' + (MOOD_LABEL[d.mood] || '平常') + '</span>' +
        (d.locked ? '<span class="moodtag">我改过</span>' : '') + '</div>' +
        '<div class="diarycard__text">' + esc(d.text) + '</div>';
      card.addEventListener('click', function () { openDiary(d.date); });
      box.appendChild(card);
    });
  }

  function openDiary(date) {
    const d = Store.getDiary(date);
    if (!d) return;
    $('diaryListWrap').classList.add('hidden');
    $('diaryDetailWrap').classList.remove('hidden');
    $('diaryDate').textContent = date;
    $('diarySticker').innerHTML = Brain.stickerFor(date);
    $('diaryText').value = d.text;
    $('diaryEngine').textContent =
      (d.engine === 'llm' ? '模型整理' : d.engine === 'user' ? '我改过的' : '内置引擎整理') +
      (d.locked ? ' · 已锁定' : '');
  }

  /* ---------- 设置 ---------- */
  function modelStatusText(text) {
    const s = Store.getSettings();
    $('modelStatus').textContent = text ||
      (Brain.llmReady(s) ? '当前：大模型 · ' + s.model : '当前：内置引擎');
  }

  function fillSettings() {
    const s = Store.getSettings();
    $('setAutoOpen').checked = !!s.autoOpen;
    $('setVoice').checked = !!s.voice;
    $('setRate').value = s.rate;
    $('rateVal').textContent = Number(s.rate).toFixed(1);
    $('setApiKey').value = s.apiKey || '';
    $('setApiBase').value = s.apiBase || '';
    $('setModel').value = s.model || '';
    modelStatusText();
  }

  async function testModel() {
    modelStatusText('正在连…');
    try {
      const ms = await Brain.ping(Store.getSettings());
      modelStatusText('连接正常，' + ms + 'ms。回应和日记都会用大模型');
    } catch (e) {
      modelStatusText('没连上：' + e.message);
    }
  }

  function bindSettings() {
    $('setAutoOpen').addEventListener('change', function (e) { Store.saveSettings({ autoOpen: e.target.checked }); });
    $('setVoice').addEventListener('change', function (e) {
      Store.saveSettings({ voice: e.target.checked });
      if (!e.target.checked) Speech.stopSpeaking();
    });
    $('setRate').addEventListener('input', function (e) {
      $('rateVal').textContent = Number(e.target.value).toFixed(1);
      Store.saveSettings({ rate: Number(e.target.value) });
    });
    [['setApiKey', 'apiKey'], ['setApiBase', 'apiBase'], ['setModel', 'model']].forEach(function (pair) {
      $(pair[0]).addEventListener('change', function (e) {
        const patch = {};
        patch[pair[1]] = e.target.value.trim();
        Store.saveSettings(patch);
        modelStatusText();
      });
    });
    $('btnTestModel').addEventListener('click', testModel);

    $('btnExport').addEventListener('click', function () {
      const blob = new Blob([Store.exportAll()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'xiaoban-backup-' + Store.today() + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      toast('备份已导出');
    });

    $('fileImport').addEventListener('change', function (e) {
      const f = e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = function () {
        const r = Store.importAll(reader.result);
        if (r.ok) {
          toast('导入完成：' + r.days + ' 天对话，' + r.diaries + ' 篇日记');
          renderToday();
        } else toast(r.error || '导入失败');
      };
      reader.readAsText(f);
      e.target.value = '';
    });

    $('btnWipe').addEventListener('click', function () {
      if (!window.confirm('会删掉这台设备上的全部对话和日记，且无法恢复。确定吗？')) return;
      Store.wipe();
      renderToday();
      renderDiaryList();
      fillSettings();
      toast('已清空');
    });
  }

  /* ---------- 开场 ---------- */
  function openingKind() {
    const meta = Store.getMeta();
    const today = Store.today();
    if (meta.lastOpen === today) return 'again';
    if (meta.lastOpen) {
      const gap = (new Date(today) - new Date(meta.lastOpen)) / 86400000;
      if (gap >= 5) return 'longAbsent';
    }
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const yd = Store.getDiary(Store.dateOf(y));
    if (yd && yd.mood === 'down') return 'lowYesterday';
    return 'first';
  }

  function greet() {
    const s = Store.getSettings();
    Store.patchMeta({ lastOpen: Store.today() });
    if (Store.getMessages().length) return;
    if (!s.autoOpen) { status('我在。想说话的时候点一下，或直接打字。'); return; }
    const text = Brain.opening(openingKind());
    Store.addMessage('ai', text);
    addBubble('ai', text);
    /* 浏览器不允许无手势自动出声，能放就放，被拦就等人点一下 */
    if (s.voice) {
      const ok = Speech.speak(text, { rate: s.rate, onend: function () { setMic('idle'); } });
      if (ok) setMic('speaking');
    }
  }

  /* ---------- 启动 ---------- */
  function init() {
    document.querySelectorAll('.navbtn').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.dataset.view); });
    });
    switchView('chat');
    renderToday();

    $('btnMic').addEventListener('click', function () {
      unlocked = true;
      Speech.unlock();
      $('tapHint').textContent = Speech.canRecognize()
        ? '说完停一下，我会接着听'
        : '这台浏览器没有语音识别，打字也能聊';
      if (Speech.isSpeaking()) { Speech.stopSpeaking(); setMic('idle'); return; }
      if (Speech.isListening()) { Speech.stopListening(); setMic('idle'); return; }
      startListening();
    });

    function submitText() {
      const v = $('textInput').value.trim();
      if (!v) return;
      $('textInput').value = '';
      unlocked = true;
      Speech.unlock();
      handleUserText(v);
    }
    $('btnSend').addEventListener('click', submitText);
    $('textInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitText(); }
    });

    $('moodFilter').addEventListener('change', renderDiaryList);
    $('btnBackDiary').addEventListener('click', function () {
      $('diaryDetailWrap').classList.add('hidden');
      $('diaryListWrap').classList.remove('hidden');
      renderDiaryList();
    });
    $('btnSaveDiary').addEventListener('click', function () {
      const date = $('diaryDate').textContent;
      const prev = Store.getDiary(date) || {};
      const all = Store.listDiaries();
      Store.saveDiary({
        text: $('diaryText').value.trim(),
        mood: prev.mood || 'flat',
        engine: 'user',
        locked: true,
        messageCount: prev.messageCount
      }, date);
      toast('已保存，这篇以后不会被覆盖');
      $('diaryEngine').textContent = '我改过的 · 已锁定';
      return all;
    });

    bindSettings();
    greet();

    if (!Speech.canRecognize()) {
      $('tapHint').textContent = '这台浏览器没有语音识别，打字也能聊';
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { Speech.stopListening(); Speech.stopSpeaking(); setMic('idle'); }
    });

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
