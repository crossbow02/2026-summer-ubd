/**
 * 구역장 섬김 팁 모으기 — Google Apps Script 웹앱 (구글시트에 연결)
 *
 *   작성   : 웹앱주소              구역장이 이름을 적고 답변
 *   관리자 : 웹앱주소?p=admin      질문 편집, 공유 설정 (비밀번호)
 *   결과   : 웹앱주소?p=results    답변 모아 보기 (비밀번호 또는 공유 링크 &k=...)
 *
 * 웹 화면(google.script.run)에서는 이름 끝에 '_'가 없는 전역 함수를 누구나 호출할 수 있다.
 * 관리자용 함수는 requireAdmin_(token), 시트 메뉴 함수는 SpreadsheetApp.getUi()로 먼저 막는다.
 */

var TZ = 'Asia/Seoul';
var QUESTION_SHEET = '질문';
var ANSWER_SHEET = '답변';
var QUESTION_HEADERS = ['질문ID', '질문', '도움말', '유형', '태그', '표시', '필수'];
var ANSWER_HEADERS = ['응답ID', '이름', '질문ID', '질문', '답변', '데이터(수정 금지)', '제출일시'];
var SPIN_SHEET = '룰렛';
var SPIN_HEADERS = ['응답ID', '이름', '결과', '확인번호', '일시'];
var LIMIT = { name: 20, text: 3000, places: 10, placeName: 80, address: 150, note: 300, tags: 20, tag: 20, questions: 40, title: 200, help: 300 };
var ANONYMOUS = '무기명';
var SESSION_SECONDS = 21600;

var DEFAULT_SETTINGS = {
  title: '구역장 섬김 나눔',
  intro: '한 해 동안 구역을 섬겨 주셔서 감사합니다.\n나눠 주신 경험은 정리해서 내년 구역장님들께 전해 드리려고 합니다.',
  open: true, shareOn: false, shareNames: true, shareKey: '',
  epoch: '', // 초기화할 때마다 바뀐다. 휴대폰에 남은 '제출함·룰렛 돌림' 표시를 지우는 데 쓴다
  // 룰렛: lotteryExpected명이 도전할 때까지 lotteryWinners명이 모두 나오도록 확률을 맞춘다
  lotteryOn: true, lotteryWinners: 3, lotteryExpected: 12, lotteryPrize: '', lotteryGuide: '이 화면을 캡처해서 담당자에게 보내 주세요.'
};

var DEFAULT_QUESTIONS = [
  { id: 'q1', title: '구역장으로 섬기면서 좋았던 점이 있다면?', help: '', type: 'text', tags: [], active: true },
  { id: 'q2', title: '처음 혹은 오랜만에 모였을 때, 모임의 긴장을 풀어주는 나만의 방법이 있다면?', help: '', type: 'text', tags: [], active: true },
  { id: 'q3', title: '보통 어떤 순서로 구역모임을 진행하셨나요?', help: '예) 간식 → 근황 나눔 → 말씀 나눔 → 기도제목 → 마침 기도', type: 'text', tags: [], active: true },
  { id: 'q4', title: '부부 간의 역할 분담은 어떻게 하셨나요?', help: '', type: 'text', tags: [], active: true },
  { id: 'q5', title: '구역모임 장소가 급하게 필요할 때, 주변에 모임할 수 있는 장소가 있다면?', help: '', type: 'text', tags: [], active: true },
  { id: 'q6', title: '구역 단체식사를 하기에 적합한 장소를 추천해주세요.', help: '여러 곳을 추천하셔도 좋아요.', type: 'place',
    tags: ['넓은 장소', '아이들이 잘 먹음', '주차 편함', '가격이 합리적', '호불호가 적음', '거리가 가까움', '놀이방 완비'], active: true },
  { id: 'q7', title: '구역 소풍 혹은 아웃팅으로 좋았던 장소를 추천해주세요.', help: '여러 곳을 추천하셔도 좋아요.', type: 'place',
    tags: ['유모차 운행 편함', '풍경 맛집', '근처에 맛집 많음', '거리가 가까움', '주차 편함', '아이들이 놀기 좋음', '놀이방 완비'], active: true },
  { id: 'q8', title: '27-28년 구역장들에게 전하고 싶은 응원의 메시지', help: '이것만은 꼭 부탁드려요!', type: 'text', tags: [], active: true, required: true }
];

// ------------------------------------------------------------------ 화면

function doGet(e) {
  var p = (e && e.parameter) || {};
  var settings = settings_();
  var file = 'Index', title = settings.title, boot;
  if (p.p === 'admin') {
    file = 'Admin'; title += ' · 관리자'; boot = {};
  } else if (p.p === 'results') {
    file = 'Results'; title += ' · 결과'; boot = { key: String(p.k || '') };
  } else {
    boot = {
      title: settings.title, intro: settings.intro, open: settings.open, limit: LIMIT, epoch: settings.epoch, lottery: lotteryOpen_(settings, spins_()),
      questions: questions_().filter(function (q) { return q.active; })
    };
  }
  boot.url = webAppUrl_();
  var t = HtmlService.createTemplateFromFile(file);
  // </script> 등이 섞여도 스크립트가 끊기지 않게 한다
  t.boot = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return t.evaluate().setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

// ------------------------------------------------------------------ 구역장: 제출

/** 시작 화면에서 이름을 확인한다. 같은 이름의 답변이 이미 있으면 taken: true */
function checkName(id, name) {
  return { taken: nameTaken_(String(id || ''), clean_(name, LIMIT.name)) };
}

/** 다른 응답이 같은 이름으로 제출돼 있는지. 본인 응답(같은 응답ID, 같은 이름)을 고치는 것은 막지 않는다. */
function nameTaken_(id, name) {
  var key = nameKey_(name), mine = false, others = false;
  if (!key || key === ANONYMOUS) return false;
  answers_().forEach(function (a) {
    if (nameKey_(a.name) !== key) return;
    if (a.id === id) mine = true; else others = true;
  });
  return others && !mine;
}

function submitResponse(payload) {
  payload = payload || {};
  if (!settings_().open) throw new Error('지금은 답변을 받지 않습니다.');
  var id = String(payload.id || '');
  if (!/^[a-z0-9]{20,40}$/.test(id)) throw new Error('잘못된 요청입니다. 페이지를 새로고침해 주세요.');
  // 무기명은 화면에서 응답ID를 버리므로 제출한 뒤에는 고칠 수 없다
  var name = payload.anonymous === true ? ANONYMOUS : clean_(payload.name, LIMIT.name);
  if (!name) throw new Error('이름을 입력해 주세요.');
  var answers = payload.answers || {}, at = now_(), rows = [], missing = '';
  questions_().forEach(function (q) {
    if (!q.active) return;
    var a = answers[q.id], data, text;
    if (q.type === 'place') {
      data = cleanPlaces_(a);
      if (!data.length) { if (q.required) missing = missing || q.title; return; }
      text = data.map(placeText_).join('\n');
    } else {
      data = typeof a === 'string' ? a.trim().slice(0, LIMIT.text) : '';
      if (!data) { if (q.required) missing = missing || q.title; return; }
      text = data;
    }
    rows.push([id, name, q.id, q.title, text, JSON.stringify(data), at].map(text_));
  });
  if (missing) throw new Error('꼭 답해 주셔야 하는 질문이 남았습니다: ' + missing);
  if (!rows.length) throw new Error('답변을 하나 이상 적어 주세요.');
  withLock_(function () {
    if (nameTaken_(id, name)) throw new Error('이미 제출하셨습니다. (' + name + '님)');
    var sh = answerSheet_(), old = rowsOf_(sh, id);
    // 새 답변을 먼저 적고 예전 답변을 지워, 중간에 실패해도 답변이 사라지지 않게 한다
    ensureRows_(sh, sh.getLastRow() + rows.length);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, ANSWER_HEADERS.length).setValues(rows);
    deleteRows_(sh, old);
  });
  return { ok: true, count: rows.length };
}

// ------------------------------------------------------------------ 룰렛

/**
 * 이름을 적고 제출한 분만 한 번 돌릴 수 있다. 건너뛴 질문이 있어도 된다. 결과는 여기서 정하고 시트에 남긴다.
 * 같은 응답ID로 다시 부르면 처음 결과를 그대로 돌려준다(연결이 끊겨도 결과가 바뀌지 않는다).
 */
function spinRoulette(id) {
  id = String(id || '');
  return withLock_(function () {
    var s = settings_(), spins = spins_();
    var mine = spins.filter(function (x) { return x.id === id; })[0];
    if (mine) return spinResult_(mine, s, true);
    if (!s.lotteryOn) throw new Error('지금은 룰렛을 돌릴 수 없습니다.');
    var answers = answers_().filter(function (a) { return a.id === id; });
    if (!answers.length) throw new Error('답변을 먼저 제출해 주세요.');
    var name = answers[0].name;
    if (nameKey_(name) === ANONYMOUS) throw new Error('무기명으로 제출하신 분은 룰렛에 참여할 수 없습니다.');
    if (spins.some(function (x) { return nameKey_(x.name) === nameKey_(name); })) throw new Error(name + '님은 이미 룰렛에 참여하셨습니다. 한 분이 한 번만 돌릴 수 있어요.');
    var left = winnersLeft_(s, spins);
    if (left <= 0) return { closed: true };
    // 남은 당첨 수 ÷ 남은 예상 인원. 예상 인원 안에서는 순서와 상관없이 확률이 같고, 당첨은 정한 수를 넘지 않는다
    var win = Math.random() < left / Math.max(left, s.lotteryExpected - spins.length);
    var spin = { id: id, name: name, win: win, code: win ? newKey_().slice(0, 6).toUpperCase() : '', at: now_() };
    var sh = ensureSheet_(SPIN_SHEET, SPIN_HEADERS), row = sh.getLastRow() + 1;
    ensureRows_(sh, row);
    sh.getRange(row, 1, 1, SPIN_HEADERS.length).setValues([[id, name, win ? '당첨' : '꽝', spin.code, spin.at].map(text_)]);
    return spinResult_(spin, s, false);
  });
}

function spinResult_(x, s, again) {
  return { win: x.win, name: x.name, code: x.code, at: x.at, again: again, prize: s.lotteryPrize, guide: s.lotteryGuide };
}

function spins_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(SPIN_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, SPIN_HEADERS.length).getValues().filter(function (r) { return r[0]; }).map(function (r) {
    return { id: String(r[0]), name: String(r[1]), win: String(r[2]) === '당첨', code: String(r[3]),
      at: r[4] instanceof Date ? Utilities.formatDate(r[4], TZ, 'yyyy-MM-dd HH:mm') : String(r[4]) };
  });
}

function winnersLeft_(s, spins) { return s.lotteryWinners - spins.filter(function (x) { return x.win; }).length; }
function lotteryOpen_(s, spins) { return !!s.lotteryOn && winnersLeft_(s, spins) > 0; }
function nameKey_(name) { return String(name).replace(/\s+/g, '').toLowerCase(); }

function cleanPlaces_(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMIT.places).map(function (p) {
    p = p || {};
    return {
      name: clean_(p.name, LIMIT.placeName), address: clean_(p.address, LIMIT.address),
      tags: cleanTags_(p.tags), note: clean_(p.note, LIMIT.note)
    };
  }).filter(function (p) { return p.name; });
}

function placeText_(p) {
  return '• ' + p.name + (p.address ? ' (' + p.address + ')' : '') +
    (p.tags.length ? ' ' + p.tags.map(function (t) { return '#' + t; }).join(' ') : '') + (p.note ? ' - ' + p.note : '');
}

// ------------------------------------------------------------------ 관리자

function adminLogin(password) {
  var props = PropertiesService.getScriptProperties(), saved = props.getProperty('ADMIN_HASH');
  if (!saved) throw new Error('비밀번호가 아직 없습니다. 구글시트 메뉴 [구역장 팁]에서 먼저 정해 주세요.');
  var cache = CacheService.getScriptCache(), fails = Number(cache.get('login_fails') || 0);
  if (fails >= 10) throw new Error('비밀번호를 여러 번 틀렸습니다. 10분 뒤에 다시 시도해 주세요.');
  if (hash_(props.getProperty('ADMIN_SALT') + String(password || '')) !== saved) {
    cache.put('login_fails', String(fails + 1), 600);
    throw new Error('비밀번호가 맞지 않습니다.');
  }
  var token = newKey_();
  cache.put('session:' + token, saved, SESSION_SECONDS);
  return { token: token };
}

function requireAdmin_(token) {
  var saved = PropertiesService.getScriptProperties().getProperty('ADMIN_HASH');
  // 비밀번호를 바꾸면 예전 로그인은 모두 풀린다
  if (!token || !saved || CacheService.getScriptCache().get('session:' + String(token)) !== saved) throw new Error('LOGIN');
}

function adminLoad(token) {
  requireAdmin_(token);
  var counts = {}, ids = {};
  answers_().forEach(function (a) { counts[a.qid] = (counts[a.qid] || 0) + 1; ids[a.id] = true; });
  return { settings: settings_(), questions: questions_(), counts: counts, limit: LIMIT, spins: spins_(), people: Object.keys(ids).length };
}

function adminSave(token, data) {
  requireAdmin_(token);
  data = data || {};
  var seen = {};
  var questions = (data.questions || []).slice(0, LIMIT.questions).map(function (q) {
    var id = /^q[a-z0-9]{1,20}$/.test(q.id || '') && !seen[q.id] ? q.id : 'q' + newKey_().slice(0, 10);
    seen[id] = true;
    return { id: id, title: clean_(q.title, LIMIT.title), help: clean_(q.help, LIMIT.help), type: q.type === 'place' ? 'place' : 'text',
      tags: q.type === 'place' ? cleanTags_(q.tags) : [], active: q.active !== false, required: !!q.required };
  });
  if (!questions.length) throw new Error('질문이 하나 이상 있어야 합니다.');
  if (questions.some(function (q) { return !q.title; })) throw new Error('내용이 비어 있는 질문이 있습니다.');
  var s = data.settings || {};
  withLock_(function () {
    writeQuestions_(questions);
    var cur = settings_();
    cur.title = clean_(s.title, 60) || DEFAULT_SETTINGS.title;
    cur.intro = String(s.intro || '').trim().slice(0, 1000);
    cur.open = !!s.open; cur.shareOn = !!s.shareOn; cur.shareNames = !!s.shareNames;
    if ('lotteryOn' in s) {
      cur.lotteryOn = !!s.lotteryOn;
      cur.lotteryWinners = Math.min(100, Math.max(0, Math.floor(Number(s.lotteryWinners)) || 0));
      cur.lotteryExpected = Math.min(1000, Math.max(1, Math.floor(Number(s.lotteryExpected)) || 1));
      cur.lotteryPrize = clean_(s.lotteryPrize, 60);
      cur.lotteryGuide = clean_(s.lotteryGuide, 200) || DEFAULT_SETTINGS.lotteryGuide;
    }
    if (cur.shareOn && !cur.shareKey) cur.shareKey = newKey_();
    saveSettings_(cur);
  });
  return adminLoad(token);
}

/** 공유 링크를 새로 만든다. 예전 링크는 더 이상 열리지 않는다. */
function adminResetShare(token) {
  requireAdmin_(token);
  withLock_(function () { var s = settings_(); s.shareKey = newKey_(); saveSettings_(s); });
  return settings_();
}

function adminDeleteResponse(token, id) {
  requireAdmin_(token);
  withLock_(function () { var sh = answerSheet_(); deleteRows_(sh, rowsOf_(sh, String(id))); });
  return { ok: true };
}

/** 받은 답변과 룰렛 기록을 비운다. 되살릴 수 있게 지우지 않고 탭 이름을 바꿔 백업으로 남긴다. 질문과 설정은 그대로다. */
function adminReset(token, word) {
  requireAdmin_(token);
  if (word !== '초기화') throw new Error('확인 문구가 맞지 않습니다.');
  withLock_(function () {
    var ss = SpreadsheetApp.getActive(), stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HHmmss');
    [ANSWER_SHEET, SPIN_SHEET].forEach(function (name) {
      var sh = ss.getSheetByName(name);
      if (sh && sh.getLastRow() > 1) sh.setName(name + ' 백업 ' + stamp);
    });
    ensureSheet_(ANSWER_SHEET, ANSWER_HEADERS);
    ensureSheet_(SPIN_SHEET, SPIN_HEADERS);
    var s = settings_(); s.epoch = newKey_().slice(0, 8); saveSettings_(s);
  });
  return adminLoad(token);
}

/** 룰렛 기록을 지운다. 그 이름으로 다시 돌릴 수 있게 되고, 당첨이었다면 당첨 자리도 다시 생긴다. */
function adminDeleteSpin(token, id) {
  requireAdmin_(token);
  withLock_(function () { var sh = ensureSheet_(SPIN_SHEET, SPIN_HEADERS); deleteRows_(sh, rowsOf_(sh, String(id))); });
  return spins_();
}

// ------------------------------------------------------------------ 결과

/** auth: {token} 관리자 또는 {key} 공유 링크 */
function loadResults(auth) {
  auth = auth || {};
  var s = settings_(), admin = false;
  if (auth.key) {
    if (!s.shareOn || !s.shareKey || String(auth.key) !== s.shareKey) throw new Error('CLOSED');
  } else {
    requireAdmin_(auth.token); admin = true;
  }
  var showNames = admin || s.shareNames, people = [], index = {};
  var questions = questions_(), known = {};
  questions.forEach(function (q) { known[q.id] = true; });
  var answers = answers_().map(function (a) {
    if (!(a.id in index)) {
      index[a.id] = people.length;
      people.push({ name: showNames ? a.name : '', at: admin ? a.at : '' });
      if (admin) people[people.length - 1].id = a.id; // 응답ID를 알면 답변을 바꿀 수 있으므로 공유 화면에는 보내지 않는다
    }
    if (!known[a.qid]) { // 답변이 있는데 지워진 질문도 결과에서는 볼 수 있게 한다
      known[a.qid] = true;
      questions.push({ id: a.qid, title: a.question, type: Array.isArray(a.data) ? 'place' : 'text', tags: [], active: false, removed: true });
    }
    return { who: index[a.id], qid: a.qid, data: a.data };
  });
  return { title: s.title, admin: admin, showNames: showNames, people: people, answers: answers,
    questions: questions.map(function (q) { return { id: q.id, title: q.title, type: q.type, tags: q.tags, removed: !!q.removed }; }) };
}

// ------------------------------------------------------------------ 저장소

function settings_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SETTINGS'), out = {}, saved = raw ? JSON.parse(raw) : {};
  var local = typeof LOCAL_SETTINGS === 'object' ? LOCAL_SETTINGS : {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { out[k] = k in saved ? saved[k] : k in local ? local[k] : DEFAULT_SETTINGS[k]; });
  return out;
}

function saveSettings_(s) {
  PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify(s));
}

function ensureSheet_(name, headers) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e6efe9');
  sh.setFrozenRows(1);
  return sh;
}

function answerSheet_() { return ensureSheet_(ANSWER_SHEET, ANSWER_HEADERS); }

function questions_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(QUESTION_SHEET);
  if (!sh || sh.getLastRow() < 2) return JSON.parse(JSON.stringify(DEFAULT_QUESTIONS));
  return sh.getRange(2, 1, sh.getLastRow() - 1, QUESTION_HEADERS.length).getValues().filter(function (r) { return r[0] && r[1]; })
    .map(function (r) {
      return { id: String(r[0]), title: String(r[1]), help: String(r[2]), type: r[3] === '장소' ? 'place' : 'text',
        tags: cleanTags_(String(r[4]).split(',')), active: String(r[5]) !== '숨김', required: String(r[6]) === '필수' };
    });
}

function writeQuestions_(questions) {
  var sh = ensureSheet_(QUESTION_SHEET, QUESTION_HEADERS), before = sh.getLastRow();
  var rows = questions.map(function (q) {
    return [q.id, q.title, q.help, q.type === 'place' ? '장소' : '글', q.tags.join(', '), q.active ? '표시' : '숨김', q.required ? '필수' : ''].map(text_);
  });
  ensureRows_(sh, rows.length + 1);
  sh.getRange(1, 1, 1, QUESTION_HEADERS.length).setValues([QUESTION_HEADERS]).setFontWeight('bold').setBackground('#e6efe9');
  sh.getRange(2, 1, rows.length, QUESTION_HEADERS.length).setValues(rows);
  if (before > rows.length + 1) sh.getRange(rows.length + 2, 1, before - rows.length - 1, QUESTION_HEADERS.length).clearContent();
}

function answers_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(ANSWER_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, ANSWER_HEADERS.length).getValues().filter(function (r) { return r[0] && r[2]; })
    .map(function (r) {
      var data;
      try { data = JSON.parse(r[5]); } catch (e) { data = String(r[4]); }
      return { id: String(r[0]), name: String(r[1]), qid: String(r[2]), question: String(r[3]), data: data,
        at: r[6] instanceof Date ? Utilities.formatDate(r[6], TZ, 'yyyy-MM-dd HH:mm') : String(r[6]) };
    });
}

function rowsOf_(sh, id) {
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues()
    .map(function (r, i) { return String(r[0]) === id ? i + 2 : 0; }).filter(Boolean);
}

function ensureRows_(sh, need) {
  var max = sh.getMaxRows();
  if (need > max) sh.insertRowsAfter(max, need - max);
}

function deleteRows_(sh, rows) {
  rows.slice().reverse().forEach(function (r) {
    // 구글시트는 고정된 머리글만 남기고 모든 줄을 지울 수 없다
    if (sh.getMaxRows() <= 2) sh.insertRowsAfter(sh.getMaxRows(), 1);
    sh.deleteRow(r);
  });
}

// ------------------------------------------------------------------ 도구

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('저장이 몰려 있습니다. 잠시 후 다시 눌러 주세요.');
  try { var out = fn(); SpreadsheetApp.flush(); return out; } finally { lock.releaseLock(); }
}

function clean_(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanTags_(tags) {
  var out = [];
  (Array.isArray(tags) ? tags : []).forEach(function (t) {
    t = clean_(String(t).replace(/[#,]/g, ' '), LIMIT.tag);
    if (t && out.indexOf(t) < 0) out.push(t);
  });
  return out.slice(0, LIMIT.tags);
}

/** 앞에 '를 붙여 수식·날짜로 바뀌지 않는 글자로 저장한다. */
function text_(v) { return "'" + String(v); }

/** 시트 메뉴에서는 getUrl()이 시험용(/dev) 주소를 줄 수 있어 deploy.sh가 적어 둔 주소를 먼저 쓴다. */
function webAppUrl_() {
  return (typeof DEPLOYED_WEBAPP_URL === 'string' && DEPLOYED_WEBAPP_URL) || ScriptApp.getService().getUrl();
}

function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }
function newKey_() { return Utilities.getUuid().replace(/-/g, ''); }
function hash_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
}

// ------------------------------------------------------------------ 구글시트 메뉴

function onOpen() {
  SpreadsheetApp.getUi().createMenu('구역장 팁')
    .addItem('시작하기 / 관리자 비밀번호 정하기', 'menuSetup')
    .addSeparator().addItem('페이지 주소 보기', 'menuLinks').addToUi();
}

function menuSetup() {
  var ui = SpreadsheetApp.getUi(), props = PropertiesService.getScriptProperties();
  if (!SpreadsheetApp.getActive().getSheetByName(QUESTION_SHEET)) writeQuestions_(DEFAULT_QUESTIONS);
  answerSheet_();
  var r = ui.prompt('관리자 비밀번호', '관리자·결과 페이지에서 쓸 비밀번호를 정해 주세요. (6자 이상)', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var pw = r.getResponseText();
  if (pw.length < 6) { ui.alert('6자 이상으로 정해 주세요.'); return; }
  var salt = newKey_();
  props.setProperties({ ADMIN_SALT: salt, ADMIN_HASH: hash_(salt + pw) });
  menuLinks();
}

function menuLinks() {
  var url = webAppUrl_();
  SpreadsheetApp.getUi().alert('페이지 주소', '작성 (구역장님께 보낼 주소)\n' + url + '\n\n관리자\n' + url + '?p=admin\n\n결과\n' + url + '?p=results',
    SpreadsheetApp.getUi().ButtonSet.OK);
}
