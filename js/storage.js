/* storage.js — 全部数据只存在本机 localStorage */
window.Store = (function () {
  const LS = window.localStorage;
  const K = {
    settings: 'xb_settings_v1',
    messages: 'xb_messages_v1',
    diaries: 'xb_diaries_v1',
    meta: 'xb_meta_v1'
  };

  const DEFAULT_SETTINGS = {
    autoOpen: true,
    voice: true,
    rate: 1.0,
    apiKey: 'pk-taqlkguvlzdfifedosyjjbbtwexhtjbooxlsbzyyrhatqwsb',
    apiBase: 'https://api.siliconflow.cn/v1',
    model: 'deepseek-ai/DeepSeek-V4.1-Flash'
  };

  function read(key, fallback) {
    try {
      const v = LS.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, val) {
    try { LS.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function dateOf(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function today() { return dateOf(new Date()); }

  function getSettings() {
    const saved = read(K.settings, {});
    const s = Object.assign({}, DEFAULT_SETTINGS, saved);
    /* 老版本可能存了空串，空串不该覆盖默认值 */
    ['apiKey', 'apiBase', 'model'].forEach(function (k) {
      if (typeof s[k] === 'string' && !s[k].trim()) s[k] = DEFAULT_SETTINGS[k];
    });
    /* 历史版本预填过的默认值都算"没自己改过"，整套换成最新默认；
       自己填过 Key、或自己改过模型名的，一律不动。 */
    const isDefaultKey = !saved.apiKey || !saved.apiKey.trim() || saved.apiKey === DEFAULT_SETTINGS.apiKey;
    const legacyModel = saved.model === 'deepseek-chat'
      || saved.model === 'deepseek-ai/DeepSeek-V4.1-Flash'
      || saved.model === 'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B';
    if (isDefaultKey && legacyModel) {
      s.apiBase = DEFAULT_SETTINGS.apiBase;
      s.model = DEFAULT_SETTINGS.model;
      s.apiKey = DEFAULT_SETTINGS.apiKey;
    }
    return s;
  }
  function saveSettings(patch) {
    const s = Object.assign(getSettings(), patch || {});
    write(K.settings, s);
    return s;
  }

  function allMessages() { return read(K.messages, {}); }
  function getMessages(date) { return allMessages()[date || today()] || []; }
  function addMessage(speaker, text, date) {
    const d = date || today();
    const all = allMessages();
    if (!all[d]) all[d] = [];
    all[d].push({ speaker: speaker, text: String(text || ''), ts: Date.now() });
    write(K.messages, all);
    return all[d];
  }
  function clearMessages(date) {
    const all = allMessages();
    delete all[date || today()];
    write(K.messages, all);
  }

  function allDiaries() { return read(K.diaries, {}); }
  function getDiary(date) { return allDiaries()[date || today()] || null; }
  function saveDiary(diary, date) {
    const d = date || today();
    const all = allDiaries();
    const prev = all[d];
    /* 用户手改过的日记，AI 不许覆盖 */
    if (prev && prev.locked && diary && diary.engine !== 'user') return prev;
    all[d] = Object.assign({}, diary, { updatedAt: Date.now() });
    write(K.diaries, all);
    return all[d];
  }
  function listDiaries() {
    const all = allDiaries();
    return Object.keys(all).sort().reverse().map(function (d) {
      return Object.assign({ date: d }, all[d]);
    });
  }

  function recentDiaryContext(days) {
    return listDiaries().slice(0, days || 3).map(function (d) {
      return d.date + '：' + String(d.text || '').slice(0, 160);
    }).join('\n');
  }

  function getMeta() { return read(K.meta, {}); }
  function patchMeta(p) { const m = Object.assign(getMeta(), p || {}); write(K.meta, m); return m; }

  /* ---------- 顺口记账 ---------- */
  function allExpenses() { return read('xb_expenses_v1', {}); }
  function listExpenses(date) { return allExpenses()[date || today()] || []; }
  function addExpense(item, date) {
    const d = date || today();
    const all = allExpenses();
    if (!all[d]) all[d] = [];
    /* 同一毫秒连记两笔也要能分别删除 */
    let ts = item.ts || Date.now();
    while (all[d].some(function (e) { return e.ts === ts; })) ts++;
    const entry = {
      amount: Number(item.amount),
      category: item.category || '其他',
      note: String(item.note || '').slice(0, 40),
      ts: ts
    };
    all[d].push(entry);
    write('xb_expenses_v1', all);
    return entry;
  }
  function removeExpense(ts, date) {
    const d = date || today();
    const all = allExpenses();
    all[d] = (all[d] || []).filter(function (e) { return e.ts !== ts; });
    write('xb_expenses_v1', all);
  }
  function expenseSummary(date) {
    const list = listExpenses(date);
    const byCategory = {};
    let total = 0;
    list.forEach(function (e) {
      total += e.amount;
      byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
    });
    return { total: Math.round(total * 100) / 100, count: list.length, byCategory: byCategory };
  }

  function exportAll() {
    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: getSettings(),
      messages: allMessages(),
      diaries: allDiaries(),
      expenses: allExpenses()
    }, null, 2);
  }

  /* 同日冲突：保留更新时间更晚的那份；用户锁定的一律不覆盖 */
  function importAll(json) {
    let data;
    try { data = typeof json === 'string' ? JSON.parse(json) : json; }
    catch (e) { return { ok: false, error: '文件不是有效的 JSON' }; }
    if (!data || typeof data !== 'object') return { ok: false, error: '备份结构不对' };

    const msgs = allMessages();
    const ds = allDiaries();
    let mCount = 0, dCount = 0;

    Object.keys(data.messages || {}).forEach(function (date) {
      const inc = Array.isArray(data.messages[date]) ? data.messages[date] : [];
      if (!inc.length) return;
      const cur = msgs[date] || [];
      const seen = {};
      cur.concat(inc).forEach(function (m) {
        if (!m || !m.text) return;
        const key = m.speaker + '|' + m.text + '|' + (m.ts || 0);
        if (seen[key]) return;
        seen[key] = true;
        cur.push(m);
      });
      cur.sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); });
      msgs[date] = cur;
      mCount++;
    });

    Object.keys(data.diaries || {}).forEach(function (date) {
      const inc = data.diaries[date];
      if (!inc || !inc.text) return;
      const cur = ds[date];
      if (cur && cur.locked) return;
      if (!cur || (inc.updatedAt || 0) >= (cur.updatedAt || 0)) {
        ds[date] = inc;
        dCount++;
      }
    });

    write(K.messages, msgs);
    write(K.diaries, ds);

    /* 账目按 ts 去重合并 */
    const exp = allExpenses();
    Object.keys(data.expenses || {}).forEach(function (date) {
      const inc = Array.isArray(data.expenses[date]) ? data.expenses[date] : [];
      if (!inc.length) return;
      const cur = exp[date] || [];
      const seen = {};
      cur.forEach(function (e) { seen[e.ts] = true; });
      inc.forEach(function (e) {
        if (!e || seen[e.ts]) return;
        cur.push(e);
        seen[e.ts] = true;
      });
      cur.sort(function (a, b) { return a.ts - b.ts; });
      exp[date] = cur;
    });
    write('xb_expenses_v1', exp);

    return { ok: true, days: mCount, diaries: dCount };
  }

  function wipe() {
    Object.keys(K).forEach(function (k) { LS.removeItem(K[k]); });
    LS.removeItem('xb_expenses_v1');
  }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    today: today, dateOf: dateOf,
    getSettings: getSettings, saveSettings: saveSettings,
    getMessages: getMessages, addMessage: addMessage, clearMessages: clearMessages,
    getDiary: getDiary, saveDiary: saveDiary, listDiaries: listDiaries,
    recentDiaryContext: recentDiaryContext,
    listExpenses: listExpenses, addExpense: addExpense,
    removeExpense: removeExpense, expenseSummary: expenseSummary,
    getMeta: getMeta, patchMeta: patchMeta,
    exportAll: exportAll, importAll: importAll, wipe: wipe
  };
})();
