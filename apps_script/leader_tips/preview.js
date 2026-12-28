// 내 컴퓨터에서 미리 보기: node preview.js → http://localhost:5071 (관리자 비밀번호 preview)
// Apps Script 기능을 흉내 내어 Code.gs를 그대로 실행한다. 데이터는 메모리에만 있고 끄면 사라진다. 배포에는 올라가지 않는다.
const http = require('http'), fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const PORT = process.env.PORT || 5071, sheets = {}, props = {}, cache = {};
function Sheet(name) { this.name = name; this.rows = []; this.max = 1000; }
Sheet.prototype = {
  setName(n) { delete sheets[this.name]; sheets[this.name = n] = this; },
  getLastRow() { let n = this.rows.length; while (n && !(this.rows[n - 1] || []).some(v => v !== '' && v !== undefined)) n--; return n; },
  getMaxRows() { return this.max; }, insertRowsAfter(_, n) { this.max += n; }, setFrozenRows() {}, deleteRow(r) { this.rows.splice(r - 1, 1); this.max--; },
  getRange(r, c, nr = 1, nc = 1) {
    if (r + nr - 1 > this.max || nr < 1) throw new Error('범위가 시트를 벗어났습니다.');
    const s = this, range = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (s.rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
      setValues(v) { if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('크기 불일치'); v.forEach((row, i) => { const t = s.rows[r - 1 + i] = s.rows[r - 1 + i] || []; row.forEach((x, j) => (t[c - 1 + j] = String(x).replace(/^'/, ''))); }); return range; },
      clearContent() { return range.setValues(Array.from({ length: nr }, () => Array(nc).fill(''))); }, setFontWeight: () => range, setBackground: () => range };
    return range;
  }
};
const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)) };
const ctx = vm.createContext({ console, encodeURIComponent,
  SpreadsheetApp: { getActive: () => ss, flush() {}, getUi() { throw new Error('시트 안에서만 실행할 수 있습니다.'); } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => (props[k] = v), setProperties: o => Object.assign(props, o) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => (cache[k] = v), remove: k => delete cache[k] }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  ScriptApp: { getService: () => ({ getUrl: () => `http://localhost:${PORT}/` }) },
  Utilities: { DigestAlgorithm: {}, Charset: {}, getUuid: () => crypto.randomUUID(), computeDigest: (_, s) => crypto.createHash('sha256').update(s).digest(), base64EncodeWebSafe: b => b.toString('base64url'), formatDate: d => new Date(d.getTime() + 9 * 36e5).toISOString().slice(0, 16).replace('T', ' ') },
  HtmlService: { createHtmlOutputFromFile: n => ({ getContent: () => fs.readFileSync(path.join(__dirname, n + '.html'), 'utf8') }),
    createTemplateFromFile: n => ({ evaluate() { const t = this, out = { setTitle: () => out, addMetaTag: (k, v) => (out.meta = `<meta name="${k}" content="${v}">`, out),
      get html() { return fs.readFileSync(path.join(__dirname, n + '.html'), 'utf8').replace(/<\?!= *(.*?) *\?>/g, (_, e) => e === 'boot' ? t.boot : ctx.include_(e.match(/'(\w+)'/)[1])).replace('<head>', '<head>' + out.meta + SHIM); } }; return out; } }) }
});
const SHIM = `<script>window.google={script:{get run(){var ok,no,p=new Proxy({},{get:function(_,f){if(f==='withSuccessHandler')return function(x){ok=x;return p};if(f==='withFailureHandler')return function(x){no=x;return p};return function(){fetch('/rpc/'+f,{method:'POST',body:JSON.stringify([].slice.call(arguments))}).then(function(r){return r.json()}).then(function(r){'error' in r?no(new Error(r.error)):ok(r.value)},no)}}});return p}}};</script>`;
['Local.gs', 'Code.gs'].map(f => path.join(__dirname, f)).filter(f => fs.existsSync(f)).forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), ctx));
Object.assign(props, { ADMIN_SALT: 's', ADMIN_HASH: ctx.hash_('spreview') });
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) {
    let body = ''; req.on('data', d => (body += d)).on('end', () => {
      const f = u.pathname.slice(5); let out;
      try { if (f.endsWith('_') || typeof ctx[f] !== 'function') throw new Error('호출할 수 없는 함수: ' + f); out = { value: ctx[f](...JSON.parse(body)) ?? null }; } catch (e) { out = { error: 'Error: ' + e.message }; }
      setTimeout(() => res.end(JSON.stringify(out)), 150);
    });
  } else if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }).html); }
  else { res.statusCode = 404; res.end(); }
}).listen(PORT, '127.0.0.1', () => console.log('http://localhost:' + PORT));
