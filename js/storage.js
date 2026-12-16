/* storage.js — 本地的一切：日记、当日会话、设置、备份 */

window.Store = (function () {
  const K = {
    diaries: 'xb.diaries.v1',
    session: 'xb.session.v1',
    settings: 'xb.settings.v1'
  };

  const DEFAULT_SETTINGS = {
    autoOpen: true,
    voice: true,
    rate: 1.0,
    apiKey: '',
    apiBase: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    onboarded: false
  };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function dayKey(date) {
    const d = date || new Date();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function today() {
    return dayKey(new Date());
  }

  /* ---------------- 设置 ---------------- */

  function getSettings() {
    const s = Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {}));
    // 老版本存过空串，这里补回默认值，避免升级后设置页一片空白
    if (!s.apiBase) s.apiBase = DEFAULT_SETTINGS.apiBase;
    if (!s.model) s.model = DEFAULT_SETTINGS.model;
    return s;
  }

  function saveSettings(patch) {
    const next = Object.assign(getSettings(), patch || {});
    write(K.settings, next);
    return next;
  }

  /* ---------------- 当日会话 ---------------- */

  function getSession() {
    const s = read(K.session, null);
    const key = today();
    if (!s || s.day !== key) {
      return { day: key, messages: [] };
    }
    if (!Array.isArray(s.messages)) s.messages = [];
    return s;
  }

  function saveSession(session) {
    if (!session || !Array.isArray(session.messages)) return;
    // 只留当天最近 200 条，避免本地存储无限膨胀
    if (session.messages.length > 200) {
      session.messages = session.messages.slice(-200);
    }
    write(K.session, session);
  }

  function pushMessage(speaker, text) {
    const s = getSession();
    s.messages.push({ speaker: speaker, text: String(text || ''), ts: Date.now() });
    saveSession(s);
    return s;
  }

  /* ---------------- 日记 ---------------- */

  function getDiaryMap() {
    const m = read(K.diaries, {});
    return m && typeof m === 'object' ? m : {};
  }

  function listDiaries() {
    const map = getDiaryMap();
    return Object.keys(map)
      .map(function (k) { return map[k]; })
      .filter(function (d) { return d && d.day && d.text; })
      .sort(function (a, b) { return a.day < b.day ? 1 : -1; });
  }

  function getDiary(day) {
    return getDiaryMap()[day] || null;
  }

  function upsertDiary(diary) {
    if (!diary || !diary.day) return null;
    const map = getDiaryMap();
    const old = map[diary.day];
    // 手动编辑过的，AI 不再覆盖
    if (old && old.manual) return old;
    map[diary.day] = diary;
    write(K.diaries, map);
    return diary;
  }

  function saveDiaryManually(day, text) {
    const map = getDiaryMap();
    const old = map[day] || { day: day, mood: 'flat', events: [] };
    map[day] = {
      day: day,
      text: String(text || '').trim(),
      mood: old.mood || 'flat',
      events: old.events || [],
      manual: true,
      updatedAt: Date.now()
    };
    write(K.diaries, map);
    return map[day];
  }

  function unlockDiary(day) {
    const map = getDiaryMap();
    if (!map[day]) return null;
    map[day].manual = false;
    map[day].updatedAt = Date.now();
    write(K.diaries, map);
    return map[day];
  }

  function deleteDiary(day) {
    const map = getDiaryMap();
    delete map[day];
    write(K.diaries, map);
  }

  /* ---------------- 备份 ---------------- */

  function exportPayload() {
    return {
      app: 'xiaoban',
      version: 1,
      exportedAt: new Date().toISOString(),
      diaries: getDiaryMap(),
      session: getSession(),
      settings: getSettings()
    };
  }

  function importPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('文件格式不对');
    }
    if (payload.app && payload.app !== 'xiaoban') {
      throw new Error('这不是小伴的备份文件');
    }
    const incoming = payload.diaries;
    if (!incoming || typeof incoming !== 'object') {
      throw new Error('备份里没有日记数据');
    }

    const map = getDiaryMap();
    let added = 0;
    let kept = 0;

    Object.keys(incoming).forEach(function (day) {
      const src = incoming[day];
      if (!src || !src.text) return;
      const cur = map[day];
      if (cur && cur.manual) { kept++; return; }
      if (cur && (cur.updatedAt || 0) >= (src.updatedAt || 0)) { kept++; return; }
      map[day] = src;
      added++;
    });

    write(K.diaries, map);

    if (payload.settings && typeof payload.settings === 'object') {
      saveSettings(payload.settings);
    }

    return { added: added, kept: kept, total: Object.keys(map).length };
  }

  return {
    today: today,
    dayKey: dayKey,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getSession: getSession,
    saveSession: saveSession,
    pushMessage: pushMessage,
    listDiaries: listDiaries,
    getDiary: getDiary,
    upsertDiary: upsertDiary,
    saveDiaryManually: saveDiaryManually,
    unlockDiary: unlockDiary,
    deleteDiary: deleteDiary,
    exportPayload: exportPayload,
    importPayload: importPayload
  };
})();
