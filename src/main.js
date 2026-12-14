import './styles.css';
import { APP, LIMITS, METHODS, STALE_DAYS, MAIL_TO, MAIL_TAG } from './config.js';
import { esc, rid, kb, fmt2, stamp, toast } from './util.js';
import * as C from './calc.js';
import * as db from './db.js';
import { parseBase } from './base.js';
import { buildExports, ensureIds, MAIL_LIMIT } from './exporter.js';
import { buildInspectionModel, drawReport, makePdf } from './report.js';
import { compressImage } from './image.js';

const LIST_MAX = 60;
const PLANTS = ['전체', '1공장', '2공장', '3공장'];
const JUDGE_CLS = { 합격: 'ok', 관찰: 'warn', 불합격: 'bad', '': 'none' };

const S = {
  D: null,          // {eq, pts, insp, policy}
  meta: null,       // {exportedAt, dataVersion}
  idx: null,
  queue: [],        // 설비 단위 저장 입력
  lastInspector: '', // 이 기기에서 마지막에 쓴 점검자 이름(새 입력의 기본값)
  view: 'list',
  q: '',
  plant: '전체',
  inspF: '전체',     // 점검자 필터: '전체' | 이름 | '미지정'
  doneOnly: false,  // 입력이 된(검사완료) 설비만
  ed: null,
  dirty: false,
  sel: new Set(),   // 내보내기 화면에서 고른 항목
  exports: [],      // 만든 ZIP [{name, blob, itemIds, eqCount, oversize, done}]
  busy: false,
  pendingBase: null, // 사이트에 새 기준 데이터가 있지만 안 내보낸 입력 때문에 보류
};

const $ = (sel, root = document) => root.querySelector(sel);
const app = () => $('#app');

// ───────────────────────── 기준 데이터 ─────────────────────────

function buildIndex(D) {
  const today = C.todayStr();
  const eqById = new Map(D.eq.map((e) => [e.id, e]));
  const ptById = new Map();
  const ptsByEq = new Map();
  const inspByPt = new Map();
  for (const r of D.insp) {
    if (!inspByPt.has(r.pointId)) inspByPt.set(r.pointId, []);
    inspByPt.get(r.pointId).push(r);
  }
  for (const a of inspByPt.values()) a.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  const info = new Map();
  const nos = new Set();
  for (const p of D.pts) {
    ptById.set(p.id, p);
    nos.add(String(p.no).toLowerCase());
    if (!ptsByEq.has(p.eqId)) ptsByEq.set(p.eqId, []);
    ptsByEq.get(p.eqId).push(p);
    info.set(p.id, C.analyze(p, eqById.get(p.eqId), D.policy, inspByPt.get(p.id), today));
  }
  for (const a of ptsByEq.values()) a.sort((x, y) => String(x.no).localeCompare(String(y.no), 'ko', { numeric: true }));
  const eqList = D.eq.map((e) => {
    const pts = ptsByEq.get(e.id) || [];
    const due = pts.filter((p) => { const n = info.get(p.id).next; return n && n <= today; }).length;
    return { e, n: pts.length, due, key: `${e.tag} ${e.name}`.toLowerCase() };
  });
  return { today, eqById, ptById, ptsByEq, inspByPt, info, nos, eqList };
}

function setBase(D, meta) {
  S.D = D;
  S.meta = meta;
  S.idx = buildIndex(D);
}

const isStale = () => {
  const t = new Date(S.meta?.exportedAt).getTime();
  return Number.isFinite(t) && Date.now() - t > STALE_DAYS * 86400000;
};
const unexported = () => S.queue.filter((i) => !i.exportedAt);

// 사이트에 함께 올린 기준 데이터. 이 파일을 바꿔 올리면 앱을 열 때 최신으로 바뀐다.
const SITE_BASE_URL = './data/eims-field-base.json';

/** 기준 데이터를 기기에 보관하고 화면에 반영 */
async function applyBase(parsed, how = '') {
  const meta = { exportedAt: parsed.meta.exportedAt, dataVersion: parsed.meta.dataVersion, fromPortal: parsed.meta.fromPortal };
  try {
    await db.setKV('base', { D: parsed.D, meta });
  } catch (e) {
    toast('기기에 보관하지 못했습니다: ' + e.message);
    return false;
  }
  setBase(parsed.D, meta);
  S.pendingBase = null;
  const sk = parsed.meta.skipped;
  const skipped = sk.eq + sk.pts + sk.history;
  toast(`${how}설비 ${parsed.D.eq.length}기 · 포인트 ${parsed.D.pts.length}개 불러옴${skipped ? ` (형식 오류 ${skipped}건 제외)` : ''}`);
  return true;
}

const confirmReplace = () => {
  const n = unexported().length;
  return !S.D || !n || confirm(`아직 메일로 보내지 않은 입력이 ${n}건 있습니다.\n기준 데이터를 바꿔도 입력은 남지만, 새 기준 데이터에 없는 설비·포인트는 수정할 수 없습니다.\n바꿀까요?`);
};

async function openBaseFile(file) {
  if (!file) return;
  let parsed;
  try {
    parsed = parseBase(await file.text());
  } catch (e) {
    return toast(e.message);
  }
  if (!confirmReplace()) return;
  if (await applyBase(parsed)) { closeEditor(); go('#/'); }
}

/** a가 b보다 새 기준 데이터인가 (내보낸 시각, 같으면 버전) */
function isNewerMeta(a, b) {
  if (!b) return true;
  const ta = new Date(a.exportedAt).getTime();
  const tb = new Date(b.exportedAt).getTime();
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta > tb;
  return Number(a.dataVersion) > Number(b.dataVersion);
}

/** 사이트의 기준 데이터를 확인. 오프라인이거나 없으면 조용히 넘어간다 */
async function checkSiteBase() {
  let parsed;
  try {
    const res = await fetch(SITE_BASE_URL, { cache: 'no-store' });
    if (!res.ok) return;
    parsed = parseBase(await res.text());
  } catch {
    return;
  }
  if (S.D && !isNewerMeta(parsed.meta, S.meta)) return;
  if (S.D && unexported().length) {
    // 입력 중인 내용이 있으면 자동으로 바꾸지 않고 안내만
    S.pendingBase = parsed;
    if (S.view === 'list') renderList();
    return;
  }
  const first = !S.D;
  if (await applyBase(parsed, first ? '' : '최신 기준 데이터로 바꿈 · ') && S.view !== 'eq') route();
}

async function reloadQueue() {
  S.queue = (await db.allQueue()).sort((a, b) => String(a.label).localeCompare(String(b.label), 'ko', { numeric: true }));
  renderBar();
}

// ───────────────────────── 라우팅 ─────────────────────────

function parseHash() {
  const h = location.hash;
  if (h.startsWith('#/eq/')) return { view: 'eq', id: decodeURIComponent(h.slice(5)) };
  if (h === '#/export') return { view: 'export' };
  if (h.startsWith('#/report/')) return { view: 'report', id: decodeURIComponent(h.slice(9)) };
  return { view: 'list' };
}

let suppressHash = false;
window.addEventListener('hashchange', () => {
  if (suppressHash) { suppressHash = false; return; }
  const next = parseHash();
  if (S.view === 'eq' && S.dirty && !(next.view === 'eq' && next.id === S.ed?.eqId)) {
    if (!confirm('저장하지 않은 입력이 있습니다. 저장하지 않고 나갈까요?')) {
      suppressHash = true;
      location.hash = '#/eq/' + encodeURIComponent(S.ed.eqId);
      return;
    }
  }
  route();
});
window.addEventListener('beforeunload', (e) => {
  if (S.view === 'eq' && S.dirty) { e.preventDefault(); e.returnValue = ''; }
});

function go(hash) {
  if (location.hash === hash || (hash === '#/' && !location.hash)) route();
  else location.hash = hash;
}

function route() {
  const r = parseHash();
  if (S.view === 'eq' && !(r.view === 'eq' && r.id === S.ed?.eqId)) closeEditor();
  S.view = r.view;
  renderHeader();
  if (r.view === 'export') return renderExport();
  if (r.view === 'report') return renderReport(r.id);
  if (!S.D) return renderWelcome();
  if (r.view === 'eq') return openEditor(r.id);
  renderList();
}

// ───────────────────────── 공통 ─────────────────────────

function renderHeader() {
  $('#net').textContent = S.meta ? `기준 v${S.meta.dataVersion ?? '-'}` : '기준 없음';
  $('#net').className = 'net ' + (S.meta && !isStale() ? 'on' : 'off');
}

function renderBar() {
  const n = unexported().length;
  $('#qcount').innerHTML = `저장 ${S.queue.length}건${n ? ` · <span class="hl">안 보냄 ${n}</span>` : ''}`;
}

const baseFileInput = (label, cls = 'btn pri') =>
  `<label class="${cls}">${label}<input type="file" accept=".json,application/json" data-file="base" hidden></label>`;

function renderWelcome() {
  app().innerHTML = `<div class="card empty">
    <h2>기준 데이터가 없습니다</h2>
    <p class="muted">포탈 담당자에게 받은 기준 데이터 파일<br>(<code>eims-field-base_YYYY-MM-DD.json</code>)을 여세요.<br>
    한 번 열면 기기에 보관되어 네트워크 없이 쓸 수 있습니다.</p>
    ${baseFileInput('기준 데이터 열기')}
  </div>`;
}

// ───────────────────────── 설비 목록 ─────────────────────────

const inspName = (it) => String(it?.inspector || '').trim();
const inspLabel = (it) => inspName(it) || '미지정';
const matchInsp = (it, f) => f === '전체' || (f === '미지정' ? !inspName(it) : inspName(it) === f);
const visibleQueue = () => S.queue.filter((i) => matchInsp(i, S.inspF));
/** 저장된 입력에서 점검자 이름을 모아 드롭다운을 만든다 */
function inspSelect() {
  const names = [...new Set(S.queue.map(inspName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const opts = ['전체', ...names, ...(S.queue.some((i) => !inspName(i)) ? ['미지정'] : [])];
  if (!opts.includes(S.inspF)) S.inspF = '전체';
  return `<label class="insp-f small">점검자 <select id="inspF">${opts.map((o) =>
    `<option value="${esc(o)}" ${o === S.inspF ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
}

/** 점검자 드롭다운만 다시 그린다(검색 입력 포커스는 그대로 둔다) */
function refreshInspSelect() {
  const el = document.querySelector('.insp-f');
  if (el) el.outerHTML = inspSelect();
}

function renderList() {
  window.scrollTo(0, 0);
  app().innerHTML = `
    ${S.pendingBase ? `<div class="card warnbox">새 기준 데이터가 있습니다(${esc(stamp(S.pendingBase.meta.exportedAt))} · v${esc(S.pendingBase.meta.dataVersion ?? '-')}).
      아직 메일로 보내지 않은 입력이 있어 자동으로 바꾸지 않았습니다. <button class="link" data-act="applyPending">지금 바꾸기</button></div>` : ''}
    ${isStale() && !S.pendingBase ? `<div class="card warnbox">기준 데이터가 ${STALE_DAYS}일 넘게 지났습니다. 포탈 담당자에게 최신 기준 데이터를 받으세요.</div>` : ''}
    <div class="search">
      <input id="q" type="search" placeholder="설비번호·설비명 검색" value="${esc(S.q)}" autocomplete="off">
      <div class="chips">
        ${PLANTS.map((p) => `<button class="chip ${S.plant === p ? 'sel' : ''}" data-act="plant" data-v="${esc(p)}">${esc(p)}</button>`).join('')}
        <label class="chip chk ${S.doneOnly ? 'sel' : ''}"><input type="checkbox" id="doneOnly" ${S.doneOnly ? 'checked' : ''}> 검사완료만</label>
      </div>
    </div>
    ${inspSelect()}
    <div id="eqResults"></div>
    <div class="foot muted">${S.meta.fromPortal ? '포탈 문서 ' : '기준 데이터 '}${esc(stamp(S.meta.exportedAt))} ${S.meta.fromPortal ? '열람' : '기준'} · v${esc(S.meta.dataVersion ?? '-')}
      <div>${baseFileInput('다른 기준 데이터 열기', 'link')}</div></div>`;
  renderResults();
}

function renderResults() {
  const q = S.q.trim().toLowerCase();
  const qm = new Map(S.queue.map((i) => [i.eqId, i]));
  const arr = S.idx.eqList.filter((x) =>
    (S.plant === '전체' || x.e.plant === S.plant)
    && (!S.doneOnly || qm.has(x.e.id))
    && (S.inspF === '전체' || (qm.has(x.e.id) && matchInsp(qm.get(x.e.id), S.inspF)))
    && (!q || x.key.includes(q)));
  arr.sort((a, b) => (qm.has(b.e.id) - qm.has(a.e.id)) || (b.due - a.due)
    || String(a.e.tag).localeCompare(String(b.e.tag), 'ko', { numeric: true }));
  const shown = arr.slice(0, LIST_MAX);
  $('#eqResults').innerHTML =
    (arr.length > LIST_MAX ? `<p class="muted small">${arr.length}기 중 ${LIST_MAX}기 표시 — 검색어를 더 입력하세요</p>` : '')
    + (shown.length ? shown.map(({ e, n, due }) => {
      const it = qm.get(e.id);
      return `
      <button class="card eq" data-act="open" data-id="${esc(e.id)}">
        <div class="eq-top"><b>${esc(e.tag)}</b>
          ${it ? '<span class="badge acc">입력됨</span>' : ''}
          ${due ? `<span class="badge warn">검사 도래 ${due}</span>` : ''}</div>
        <div class="eq-name">${esc(e.name)}</div>
        <div class="muted small">${[e.plant, e.type, e.grade ? e.grade + '등급' : '', `포인트 ${n}`].filter(Boolean).map(esc).join(' · ')}</div>
        ${it ? `<div class="muted small">점검자 ${esc(inspLabel(it))}</div>` : ''}
      </button>`;
    }).join('') : '<div class="card empty muted">조건에 맞는 설비가 없습니다</div>');
}

// ───────────────────────── 설비 입력 ─────────────────────────

/** 기기에 파일(blob)이 없는 사진·도면 수 */
const missingImages = (d) => [...(d.photos || []), ...(d.drawings || [])].filter((x) => !x.blob).length;

function blankDraft(eqId) {
  return { eqId, date: C.todayStr(), method: 'UT', vals: {}, newPts: [], text: '', photos: [], drawings: [], ids: {} };
}

async function openEditor(eqId) {
  const eq = S.idx.eqById.get(eqId);
  if (!eq) { toast('기준 데이터에 없는 설비입니다. 저장된 입력은 내보낼 수 있습니다'); return go('#/export'); }
  if (S.ed?.eqId !== eqId) {
    closeEditor();
    const item = S.queue.find((i) => i.eqId === eqId);
    const d = item ? structuredClone(item.draft) : blankDraft(eqId);
    // 예전(서버 저장) 버전에서 서버에만 있던 사진·도면은 이 기기에 파일이 없다 — 빼고 알린다
    const lost = missingImages(d);
    if (lost) {
      d.photos = d.photos.filter((x) => x.blob);
      d.drawings = d.drawings.filter((x) => x.blob);
      toast(`이 기기에 없는 사진·도면 ${lost}장은 빠졌습니다(예전 서버 저장분)`);
    }
    for (const x of [...d.photos, ...d.drawings]) x.url = URL.createObjectURL(x.blob);
    S.ed = { ...d, qid: item?.id || null, exportedAt: item?.exportedAt || '', adding: null,
      inspector: item ? inspName(item) : (S.lastInspector || '') };
    S.dirty = false;
  }
  renderEditor();
}

function closeEditor() {
  if (!S.ed) return;
  for (const x of [...S.ed.photos, ...S.ed.drawings]) URL.revokeObjectURL(x.url);
  S.ed = null;
  S.dirty = false;
}

const curEq = () => S.idx.eqById.get(S.ed.eqId);
const edPoints = () => [...(S.idx.ptsByEq.get(S.ed.eqId) || []), ...S.ed.newPts];
const findPt = (pid) => S.idx.ptById.get(pid) || S.ed.newPts.find((x) => x.id === pid);
const isNewPt = (id) => S.ed.newPts.some((p) => p.id === id);

function renderEditor() {
  window.scrollTo(0, 0);
  const eq = curEq();
  const ed = S.ed;
  app().innerHTML = `
    <div class="ed-head">
      <button class="btn ghost" data-act="back">‹ 설비 목록</button>
      ${S.queue.some((i) => i.eqId === ed.eqId) ? `<button class="btn" data-act="report" data-id="${esc(ed.eqId)}">레포트</button>` : ''}
      ${ed.qid ? (ed.exportedAt ? `<span class="badge ok">보냄 ${esc(stamp(ed.exportedAt))}</span>` : '<span class="badge acc">저장됨</span>') : ''}
    </div>
    <div class="card">
      <div class="eq-top"><b class="big">${esc(eq.tag)}</b></div>
      <div class="eq-name">${esc(eq.name)}</div>
      <div class="muted small">${[eq.plant, eq.process, eq.type, eq.grade ? eq.grade + '등급' : '', eq.material].filter(Boolean).map(esc).join(' · ')}</div>
    </div>
    <div class="card">
      <label>점검자 <input id="edInspector" maxlength="${LIMITS.inspector}" value="${esc(ed.inspector || '')}" placeholder="예: 홍길동"></label>
      <div class="muted small">이 입력을 한 사람의 이름입니다. 비워 두면 '미지정'으로 저장됩니다.</div>
    </div>
    ${ed.exportedAt ? '<div class="card warnbox small">이미 메일로 보낸 입력입니다. 고친 뒤 다시 보내면 같은 id로 나가므로, 포탈에 이미 가져온 항목은 바뀌지 않고 건너뜁니다. 고친 내용은 포탈 담당자에게 알려 주세요.</div>' : ''}

    <section class="card">
      <h2>① 도면 촬영 <span class="muted small" id="dwCount"></span></h2>
      <p class="muted small">기존 도면은 포탈에서 확인하세요(기준 데이터 v1에는 도면이 없습니다).</p>
      <div class="thumbs" id="drawings"></div>
    </section>

    <section class="card">
      <h2>② 측정값</h2>
      <div class="row2">
        <label>측정일 <input type="date" id="mDate" value="${esc(ed.date)}" max="${esc(C.todayStr())}"></label>
        <label>검사방법 <select id="mMethod">${METHODS.map((m) => `<option ${m === ed.method ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      </div>
      <div id="ptList"></div>
      <div id="addPt"></div>
    </section>

    <section class="card">
      <h2>③ 육안점검 결과</h2>
      <textarea id="vText" rows="5" maxlength="${LIMITS.text}" placeholder="점검 내용을 자유롭게 적으세요">${esc(ed.text)}</textarea>
      <div class="muted small right" id="vCount"></div>
    </section>

    <section class="card">
      <h2>④ 사진 <span class="muted small" id="phCount"></span></h2>
      <div class="thumbs" id="photos"></div>
    </section>

    <button class="btn pri wide" data-act="save">저장</button>
    ${ed.qid ? '<button class="btn danger wide" data-act="clearEq">이 설비 입력 지우기</button>' : ''}`;
  renderDrawings();
  renderPoints();
  renderAddPt();
  renderPhotos();
  renderTextCount();
}

function renderDrawings() {
  const n = S.ed.drawings.length;
  $('#dwCount').textContent = `${n}/${LIMITS.drawings}`;
  $('#drawings').innerHTML = S.ed.drawings.map((d, i) => `
    <div class="thumb dw new"><button class="tap" data-act="view" data-k="drawings" data-i="${i}"><img src="${esc(d.url)}" alt=""></button>
      <span class="cap">새 도면 · ${kb(d.blob.size)}</span>
      <button class="x" data-act="delImg" data-k="drawings" data-i="${i}" aria-label="삭제">×</button></div>`).join('')
    + (n >= LIMITS.drawings ? '' : `
    <label class="thumb dw add">+ 도면 촬영/선택<input type="file" accept="image/*" capture="environment" data-file="drawings" hidden></label>`);
}

function pointRow(p) {
  const fresh = isNewPt(p.id);
  const a = fresh ? null : S.idx.info.get(p.id);
  const last = a?.last;
  const due = a?.next && a.next <= S.idx.today;
  const v = S.ed.vals[p.id] || { value: '', nt: false };
  const sub = [
    last ? `최근 ${fmt2(last.value)}mm` : '측정 이력 없음',
    last?.date, p.loc,
    C.num(p.tmin) !== null ? `최소허용 ${p.tmin}` : '',
    C.num(p.nom) !== null ? `공칭 ${p.nom}` : '',
  ].filter(Boolean);
  return `<div class="pt" data-pid="${esc(p.id)}">
    <div class="pt-top">
      <span class="dot ${C.rlLevel(a?.rl ?? null)}"></span><b>${esc(p.no)}</b>
      <span class="muted small">${esc(p.kind)}</span>
      ${due ? '<span class="badge warn">도래</span>' : ''}
      ${fresh ? `<span class="badge acc">신규</span><button class="link" data-act="delPt" data-id="${esc(p.id)}">빼기</button>` : ''}
    </div>
    <div class="muted small">${sub.map(esc).join(' · ')}</div>
    <div class="pt-in">
      <input type="number" inputmode="decimal" step="0.01" min="0" class="val" data-pid="${esc(p.id)}"
        value="${esc(v.nt ? '' : v.value)}" ${v.nt ? 'disabled' : ''} placeholder="두께"><span class="muted">mm</span>
      <label class="nt"><input type="checkbox" data-nt="${esc(p.id)}" ${v.nt ? 'checked' : ''}> NT</label>
      <span class="res" id="res-${esc(p.id)}"></span>
    </div></div>`;
}

function renderPoints() {
  const pts = edPoints();
  $('#ptList').innerHTML = pts.length ? pts.map(pointRow).join('') : '<p class="muted small">측정포인트가 없습니다. 아래에서 추가하세요.</p>';
  for (const p of pts) renderResult(p.id);
}

function previewOf(pid, value) {
  return C.preview(findPt(pid), curEq(), S.D.policy, S.idx.inspByPt.get(pid) || [], S.ed.date, value, S.idx.today);
}

/** 입력 즉시 판정·잔여수명·차기검사일 */
function renderResult(pid) {
  const el = document.getElementById('res-' + pid);
  if (!el) return;
  const v = S.ed.vals[pid];
  if (!v || v.nt) { el.innerHTML = v?.nt ? '<span class="badge none">Not Taken</span>' : ''; return; }
  const n = C.num(v.value);
  if (v.value === '' || n === null || n < 0) { el.innerHTML = v.value === '' ? '' : '<span class="badge bad">값 확인</span>'; return; }
  const r = previewOf(pid, n);
  el.innerHTML = `<span class="badge ${JUDGE_CLS[r.judge]}">${r.judge || '미판정'}</span>
    ${r.rl !== null ? `<span class="small">잔여 ${r.rl >= 100 ? '100+' : Math.max(0, r.rl).toFixed(1)}년</span>` : ''}
    ${r.next ? `<span class="small">차기 ${esc(r.next)}</span>` : ''}`;
}

function allNos() {
  const s = new Set(S.idx.nos);
  for (const p of S.ed.newPts) s.add(String(p.no).toLowerCase());
  return s;
}

function renderAddPt() {
  const a = S.ed.adding;
  if (!a) { $('#addPt').innerHTML = '<button class="btn ghost wide" data-act="addPt">+ 측정포인트 추가</button>'; return; }
  const kinds = C.kindsFor(curEq().type);
  $('#addPt').innerHTML = `<div class="addform">
    <div class="row2">
      <label>종류 <select id="apKind">${kinds.map((k) => `<option ${k === a.kind ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
      <label>포인트번호 <input id="apNo" value="${esc(a.no)}" maxlength="${LIMITS.noLen}"></label>
    </div>
    <div class="row2">
      <label>공칭두께(mm) <input id="apNom" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(a.nom)}"></label>
      <label>최소허용두께(mm) <input id="apTmin" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(a.tmin)}"></label>
    </div>
    <label>위치 설명 <input id="apLoc" value="${esc(a.loc)}" maxlength="200"></label>
    <div class="row2"><button class="btn ghost" data-act="apCancel">취소</button><button class="btn pri" data-act="apOk">추가</button></div>
  </div>`;
}

function renderPhotos() {
  const n = S.ed.photos.length;
  $('#phCount').textContent = `${n}/${LIMITS.photos}`;
  $('#photos').innerHTML = S.ed.photos.map((p, i) => `
    <div class="thumb ph"><button class="tap" data-act="view" data-k="photos" data-i="${i}"><img src="${esc(p.url)}" alt=""></button>
      <span class="cap">${kb(p.blob.size)}</span>
      <button class="x" data-act="delImg" data-k="photos" data-i="${i}" aria-label="삭제">×</button></div>`).join('')
    + (n >= LIMITS.photos ? '' : `<label class="thumb ph add">+ 사진<input type="file" accept="image/*" multiple data-file="photos" hidden></label>`);
}

function renderTextCount() {
  $('#vCount').textContent = `${S.ed.text.length.toLocaleString()} / ${LIMITS.text.toLocaleString()}자`;
}

async function addFiles(kind, files) {
  const max = kind === 'photos' ? LIMITS.photos : LIMITS.drawings;
  const room = max - S.ed[kind].length;
  const list = [...files].slice(0, Math.max(0, room));
  if (files.length > list.length) toast(`최대 ${max}장까지입니다`);
  const eqId = S.ed.eqId;
  let fail = 0;
  for (const [i, f] of list.entries()) {
    toast(`압축 중… ${i + 1}/${list.length}`);
    try {
      const blob = await compressImage(f, kind === 'drawings' ? 'drawing' : 'photo');
      if (S.ed?.eqId !== eqId) return; // 그 사이 화면을 떠남
      const x = { blob, url: URL.createObjectURL(blob) };
      if (kind === 'drawings') x.id = rid('fd');
      S.ed[kind].push(x);
      S.dirty = true;
      kind === 'photos' ? renderPhotos() : renderDrawings();
    } catch (e) {
      fail++;
      toast(`${f.name}: ${e.message}`);
    }
  }
  if (list.length && !fail) toast(`${list.length}장 추가했습니다`);
}

function viewer(src, caption) {
  const ov = document.createElement('div');
  ov.className = 'viewer';
  ov.innerHTML = `<img src="${esc(src)}" alt=""><div class="vcap">${esc(caption)} · 눌러서 닫기</div>`;
  ov.addEventListener('click', () => ov.remove());
  document.body.appendChild(ov);
}

function confirmAddPt() {
  const kind = $('#apKind').value;
  const no = $('#apNo').value.trim();
  const nom = $('#apNom').value.trim();
  const tmin = $('#apTmin').value.trim();
  const loc = $('#apLoc').value.trim();
  if (!no) return toast('포인트번호를 입력하세요');
  if (no.length > LIMITS.noLen) return toast(`포인트번호는 ${LIMITS.noLen}자 이하`);
  if (allNos().has(no.toLowerCase())) return toast('이미 있는 포인트번호입니다');
  if (!C.kindsFor(curEq().type).includes(kind)) return toast('추가할 수 없는 종류입니다');
  const dims = {};
  for (const [k, raw, label] of [['nom', nom, '공칭두께'], ['tmin', tmin, '최소허용두께']]) {
    if (raw === '') { dims[k] = null; continue; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > LIMITS.maxDim) return toast(`${label}는 0~${LIMITS.maxDim}`);
    dims[k] = n;
  }
  if (dims.nom !== null && dims.tmin !== null && dims.tmin > dims.nom) return toast('최소허용두께가 공칭두께보다 큽니다');
  S.ed.newPts.push({ id: rid('fp'), eqId: S.ed.eqId, no, kind, nom: dims.nom, tmin: dims.tmin, loc });
  S.ed.adding = null;
  S.dirty = true;
  renderPoints();
  renderAddPt();
}

const VALUE_RE = /^(\d+(\.\d{0,2})?|\.\d{1,2})$/;

/** 입력값 정리·검증 → {err} 또는 {sub, draft} */
function collect() {
  const ed = S.ed;
  if (!C.isDate(ed.date)) return { err: '측정일을 확인하세요' };
  if (ed.date > C.todayStr()) return { err: '측정일은 미래일 수 없습니다' };
  const valid = new Set(edPoints().map((p) => p.id));
  const vals = {};
  for (const [pid, v] of Object.entries(ed.vals)) {
    if (!valid.has(pid)) continue;
    const p = findPt(pid);
    if (v.nt) { vals[pid] = { value: '', nt: true, judge: '', no: p.no }; continue; }
    const s = String(v.value ?? '').trim();
    if (s === '') continue;
    if (!VALUE_RE.test(s)) return { err: `${p.no}: 측정값은 0 이상, 소수 2자리까지의 숫자여야 합니다` };
    if (Number(s) > LIMITS.maxValue) return { err: `${p.no}: 측정값이 너무 큽니다` };
    // 판정·포인트번호를 저장 시점에 고정(기준 데이터를 바꿔도 내보낼 수 있게)
    vals[pid] = { value: s, nt: false, judge: previewOf(pid, Number(s)).judge, no: p.no };
  }
  const text = ed.text.trim() ? ed.text : '';
  const nVals = Object.keys(vals).length;
  if (!ed.drawings.length && !ed.newPts.length && !nVals && !text && !ed.photos.length) {
    return { err: '입력한 것이 없습니다' };
  }
  // id는 처음 저장할 때 만들고 계속 같은 값을 쓴다(6-3)
  const ids = { ...ed.ids };
  if ((text || ed.photos.length) && !ids.visit) ids.visit = rid('fv');
  for (const pid of Object.keys(vals)) ids['r' + pid] ||= rid('fr');
  const sub = [
    ed.drawings.length && `도면 ${ed.drawings.length}`,
    ed.newPts.length && `새 포인트 ${ed.newPts.length}`,
    nVals && `측정 ${nVals}`,
    text && '육안점검',
    ed.photos.length && `사진 ${ed.photos.length}`].filter(Boolean).join(' · ');
  return {
    sub,
    draft: {
      eqId: ed.eqId, date: ed.date, method: ed.method, vals, text,
      newPts: ed.newPts.map((p) => ({ ...p })),
      photos: ed.photos.map(({ blob, key }) => ({ blob, key })),
      drawings: ed.drawings.map(({ id, blob, key }) => ({ id, blob, key })),
      ids,
    },
  };
}

async function saveDraft() {
  const r = collect();
  if (r.err) return toast(r.err);
  const insp = (S.ed.inspector || '').trim().slice(0, LIMITS.inspector);
  if (/\d{6,}/.test(insp)) return toast('점검자 칸에는 사번이 아닌 이름만 넣으세요');
  const existing = S.queue.find((i) => i.eqId === S.ed.eqId);
  const item = {
    id: existing?.id || S.ed.qid || rid('q'), eqId: S.ed.eqId, label: curEq().tag, sub: r.sub,
    savedAt: C.isoLocal(), exportedAt: '', // 고치면 다시 '안 보냄'
    base: { dataVersion: S.meta.dataVersion, exportedAt: S.meta.exportedAt },
    draft: r.draft, rev: existing?.rev || 0, inspector: insp,
  };
  try {
    await db.putQueue(item);
  } catch (e) {
    return toast('기기에 저장하지 못했습니다: ' + e.message);
  }
  await reloadQueue();
  if (insp) { S.lastInspector = insp; db.setKV('lastInspector', insp).catch(() => {}); }
  S.dirty = false;
  toast('저장했습니다');
  go('#/');
}

async function clearItem(id) {
  const item = S.queue.find((i) => i.id === id);
  if (!item) return;
  const warn = item.exportedAt ? '' : '\n아직 메일로 보내지 않은 입력입니다!';
  if (!confirm(`${item.label} 입력을 이 기기에서 지울까요? 되돌릴 수 없습니다.${warn}`)) return;
  await db.delQueue(id);
  S.sel.delete(id);
  S.exports = [];
  await reloadQueue();
  if (S.view === 'eq') { S.dirty = false; go('#/'); } else renderExport();
  toast('지웠습니다');
}

// ───────────────────────── 내보내기 ─────────────────────────

function renderExport() {
  window.scrollTo(0, 0);
  const canShare = !!navigator.canShare;
  const vq = visibleQueue();
  app().innerHTML = `
    <div class="ed-head"><button class="btn ghost" data-act="back">‹ 설비 목록</button><h2 class="inline">저장된 입력 · 메일로 보내기</h2></div>
    <div class="card">
      <p class="muted small" style="margin:0 0 6px">점검자는 입력마다 정합니다. 아래 목록에서 점검자별로 골라 보낼 수 있습니다.</p>
      ${inspSelect()}
      <div class="muted small" style="margin-top:8px">받는 사람(포탈 담당자)</div>
      <div class="row2" style="align-items:center"><b style="flex:1">${esc(MAIL_TO)}</b><button class="btn" data-act="copyMail">주소 복사</button></div>
      <div class="muted small" style="margin-top:6px">${S.meta
        ? `기준 데이터 ${esc(stamp(S.meta.exportedAt))} · v${esc(S.meta.dataVersion ?? '-')}${isStale() ? ' · <span class="err">오래됨</span>' : ''}`
        : '기준 데이터 없음'}</div>
    </div>
    ${S.queue.length ? `
      <div class="selbar">
        <label class="nt"><input type="checkbox" id="selAll" ${vq.length && vq.every((x) => S.sel.has(x.id)) ? 'checked' : ''}> 전체 선택</label>
        <span class="muted small">${S.sel.size}건 선택</span>
      </div>
      ${vq.map((i) => `
      <div class="card qrow">
        <input type="checkbox" class="qsel" data-id="${esc(i.id)}" ${S.sel.has(i.id) ? 'checked' : ''} aria-label="선택">
        <button class="tap qmain" data-act="open" data-id="${esc(i.eqId)}">
          <b>${esc(i.label)}</b>
          ${i.exportedAt ? `<span class="badge ok">보냄 ${esc(stamp(i.exportedAt))}</span>` : '<span class="badge acc">안 보냄</span>'}
          <div class="muted small">${esc(i.draft.date)} · 점검자 ${esc(inspLabel(i))} · ${esc(i.sub)}</div>
        </button>
        <button class="btn" data-act="report" data-id="${esc(i.eqId)}">레포트</button>
        <button class="btn ghost" data-act="delQ" data-id="${esc(i.id)}">입력 지우기</button>
      </div>`).join('')}
      <div class="row2">
        <button class="btn" data-act="exportSel" ${S.sel.size && !S.busy ? '' : 'disabled'}>선택 파일 만들기</button>
        <button class="btn pri" data-act="exportAll" ${S.busy || !unexported().length ? 'disabled' : ''}>안 보낸 것 파일 만들기 (${unexported().length})</button>
      </div>
      <div id="exportOut"></div>
      <p class="muted small">파일(ZIP)을 만든 뒤 [메일로 보내기]를 누르면 휴대폰 공유 화면이 열립니다. 회사 메일 앱을 고르고
        받는 사람에 위 주소를 넣어 보내세요(공유로는 받는 사람을 미리 채울 수 없습니다). 메일 한 통에 ${Math.round(MAIL_LIMIT / 1e6)}MB를 넘지 않게 나눕니다.
        이미 보낸 입력을 다시 보내려면 골라서 [선택 파일 만들기]를 누르세요.<br>
        보낸 입력은 자동으로 지우지 않습니다. 포탈 담당자가 가져온 것을 확인한 뒤 [입력 지우기]로 정리하세요.
        같은 입력을 다시 보내도 같은 id라 포탈에 중복으로 들어가지 않습니다.${canShare ? '' : '<br>이 브라우저는 공유하기를 지원하지 않습니다. [메일로 보내기]를 누르면 파일을 내려받고 새 메일을 엽니다 — 내려받은 파일을 첨부하세요.'}</p>`
    : '<div class="card empty muted">저장된 입력이 없습니다</div>'}`;
  renderExportOut();
}

function renderExportOut() {
  const el = $('#exportOut');
  if (!el || !S.exports.length) return;
  const status = (f) => (f.done ? '<span class="okc">메일 앱으로 넘김 — 메일 앱에서 보냈는지 확인하세요</span>' : '');
  el.innerHTML = `<div class="card outbox"><h2>만든 파일 ${S.exports.length}개</h2>
    ${S.exports.map((f, i) => `<div class="outrow">
      <div><b class="small">${esc(f.name)}</b><div class="muted small">설비 ${f.eqCount}기 · ${(f.blob.size / 1048576).toFixed(1)}MB
        ${f.oversize ? ' · <span class="err">한 설비가 한도를 넘어 나눌 수 없음</span>' : ''}</div>
        <div class="small">${status(f)}</div></div>
      <div class="outbtns">
        <button class="btn pri" data-act="mail" data-i="${i}">메일로 보내기</button>
        <button class="btn" data-act="download" data-i="${i}">내려받기</button>
      </div></div>`).join('')}
    <p class="muted small">파일이 여러 개면 메일도 파일마다 한 통씩 보냅니다. 받는 사람: ${esc(MAIL_TO)}</p></div>`;
}

/** 한 파일의 입력이 모두 같은 점검자면 그 이름, 섞였으면 '' */
function commonInspector(ids) {
  const names = new Set(ids.map((id) => inspName(S.queue.find((i) => i.id === id))));
  return names.size === 1 ? [...names][0] : '';
}

async function doExport(items) {
  if (!items.length || S.busy) return;
  const broken = items.filter((it) => missingImages(it.draft));
  if (broken.length) {
    return toast(`${broken.map((it) => it.label).join(', ')}: 이 기기에 없는 사진·도면이 있습니다. 입력을 열어 확인하고 다시 저장하세요`);
  }
  S.busy = true;
  S.exports = []; // 이전 결과를 남겨 두면 옛 파일을 보낼 수 있음
  renderExport();
  toast('파일 만드는 중…');
  try {
    for (const it of items) {
      // 빠진 id가 있으면 채워서 저장한다(다음 내보내기에도 같은 id가 나가게)
      if (ensureIds(it)) await db.putQueue(it);
    }
    S.exports = await buildExports(items, { app: APP, limit: MAIL_LIMIT });
  } catch (e) {
    toast('파일을 만들지 못했습니다: ' + e.message);
  } finally {
    S.busy = false;
  }
  renderExport();
  $('#exportOut')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** 메일 앱으로 넘기거나 내려받았으면 그 파일의 설비들을 '보냄'으로 */
async function markExported(f) {
  f.done = true;
  const at = C.isoLocal();
  for (const id of f.itemIds) {
    const it = S.queue.find((x) => x.id === id);
    if (it && !it.exportedAt) {
      it.exportedAt = at;
      await db.putQueue(it).catch(() => {});
    }
  }
  await reloadQueue();
  if (S.view === 'export') renderExport();
}

function download(f) {
  const url = URL.createObjectURL(f.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  markExported(f);
}

// ── 메일로 보내기 ──
// 휴대폰 공유(Web Share)로 ZIP을 회사 메일 앱에 첨부한다. 공유로는 받는 사람을 채울 수 없어 주소를 안내·복사한다.
// 공유를 못 쓰면 파일을 내려받고 받는 사람·제목이 채워진 새 메일(mailto)을 연다(첨부는 사람이 한다).
const mailSubject = (f) => `${MAIL_TAG} ${f.name.replace(/\.zip$/, '')} (설비 ${f.eqCount}기)`;
function mailBody(f) {
  const names = f.itemIds.map((id) => S.queue.find((x) => x.id === id)).filter(Boolean)
    .map((it) => `- ${it.label} (${it.draft.date}, 점검자 ${inspLabel(it)})`);
  return `현장 설비검사 입력 파일을 보냅니다.\n받는 사람: ${MAIL_TO}\n첨부: ${f.name}\n\n${names.join('\n')}\n\n포탈 [데이터 관리 › 현장 입력 ZIP 가져오기]로 반영해 주세요.\n(${APP})`;
}

async function copyMail() {
  try { await navigator.clipboard.writeText(MAIL_TO); toast('주소를 복사했습니다'); } catch { toast(MAIL_TO); }
}

async function mail(f) {
  const file = new File([f.blob], f.name, { type: 'application/zip' });
  let canFiles = false;
  try { canFiles = !!navigator.canShare?.({ files: [file] }); } catch { /* 아래 대안 */ }
  if (canFiles) {
    navigator.clipboard?.writeText(MAIL_TO).catch(() => {});
    try {
      await navigator.share({ files: [file], title: mailSubject(f), text: mailBody(f) });
      toast(`메일 앱에서 받는 사람(${MAIL_TO})을 넣어 보냈는지 확인하세요`);
      return markExported(f);
    } catch (e) {
      if (e.name === 'AbortError') return;
      toast('공유하지 못해 파일을 내려받고 새 메일을 엽니다');
    }
  }
  download(f);
  setTimeout(() => {
    location.href = `mailto:${MAIL_TO}?subject=${encodeURIComponent(mailSubject(f))}&body=${encodeURIComponent(mailBody(f) + '\n\n※ 내려받은 파일을 첨부해 주세요.')}`;
  }, 600);
}

// ───────────────────────── 레포트 (배관 두께 측정 결과) ─────────────────────────

let reportRun = 0;

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const canvasBlob = (c, type, q) => new Promise((res, rej) =>
  c.toBlob((b) => (b ? res(b) : rej(new Error('그림을 만들지 못했습니다'))), type, q));

async function shareReport() {
  const r = S.report;
  if (!r) return;
  const file = new File([r.pdf], `${r.base}.pdf`, { type: 'application/pdf' });
  try {
    await navigator.share({ files: [file], title: r.base });
  } catch (e) {
    if (e.name !== 'AbortError') toast('공유하지 못했습니다. PDF 저장을 쓰세요');
  }
}

/** 저장된 입력 한 건으로 레포트를 만든다. 사진이 기기에 없으면 서버에서 받는다 */
async function renderReport(eqId) {
  const run = ++reportRun;
  window.scrollTo(0, 0);
  const item = S.queue.find((i) => i.eqId === eqId);
  if (!item) {
    app().innerHTML = '<div class="ed-head"><button class="btn ghost" data-act="back">‹ 설비 목록</button></div><div class="card empty muted">저장된 입력이 없습니다</div>';
    return;
  }
  app().innerHTML = '<div class="card empty muted">레포트 만드는 중…</div>';
  try {
    const eq = S.idx.eqById.get(eqId);
    const model = buildInspectionModel({ item, eq, ptsOfEq: S.idx.ptsByEq.get(eqId) || [], ptById: S.idx.ptById, policy: S.D.policy, inspByPt: S.idx.inspByPt, today: S.idx.today });
    model.issuedAt = C.isoLocal().slice(0, 16).replace('T', ' ');
    const dw = item.draft.drawings.find((x) => x.blob);
    const img = dw ? await createImageBitmap(dw.blob) : null;
    // 점검 사진(도면 제외)
    const photos = [];
    for (const x of item.draft.photos) if (x.blob) photos.push(await createImageBitmap(x.blob));
    const canvas = drawReport(model, img, photos);
    const png = await canvasBlob(canvas, 'image/png');
    const jpg = await canvasBlob(canvas, 'image/jpeg', 0.92);
    const pdf = new Blob([makePdf(new Uint8Array(await jpg.arrayBuffer()), canvas.width, canvas.height)], { type: 'application/pdf' });
    if (run !== reportRun) return;
    if (S.report?.url) URL.revokeObjectURL(S.report.url);
    // 파일 이름은 영문·숫자만 쓴다(일부 휴대폰 브라우저가 한글 이름을 바꿔 버림)
    const safeTag = model.tag.replace(/[^0-9A-Za-z_-]/g, '_') || 'eq';
    S.report = { eqId, base: `thickness_${safeTag}_${model.date}`, png, pdf, url: URL.createObjectURL(png) };
  } catch (e) {
    if (run !== reportRun) return;
    app().innerHTML = `<div class="ed-head"><button class="btn ghost" data-act="back">‹ 설비 목록</button></div>
      <div class="card empty"><p class="err">레포트를 만들지 못했습니다: ${esc(e.message)}</p>
      <p class="muted small">사진이 있으면 인터넷에 연결된 상태에서 다시 여세요.</p></div>`;
    return;
  }
  app().innerHTML = `
    <div class="ed-head"><button class="btn ghost" data-act="back">‹ 설비 목록</button><h2 class="inline">레포트</h2></div>
    <div class="card rep-card"><img src="${S.report.url}" alt="레포트 미리보기"></div>
    <div class="row2">
      <button class="btn pri" data-act="repSave" data-k="pdf">PDF 저장</button>
      <button class="btn" data-act="repSave" data-k="png">사진(PNG) 저장</button>
    </div>
    ${navigator.canShare ? '<div class="row2"><button class="btn" data-act="repShare">공유</button></div>' : ''}
    <p class="muted small">레포트는 저장된 입력으로 만들어집니다. 판정과 계산은 앱 기준(calc.js)과 같습니다. 기준 데이터에 최소요구두께가 없는 설비는 "미판정"으로 나옵니다.</p>`;
}

// ───────────────────────── 이벤트 ─────────────────────────

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const { act, id, i, k, v } = t.dataset;
  switch (act) {
    case 'report': return go('#/report/' + encodeURIComponent(id));
    case 'repSave': return saveBlob(S.report[k], `${S.report.base}.${k === 'pdf' ? 'pdf' : 'png'}`);
    case 'repShare': return shareReport();
    case 'plant': S.plant = v; return renderList();
    case 'applyPending':
      if (S.pendingBase && confirmReplace() && await applyBase(S.pendingBase, '최신 기준 데이터로 바꿈 · ')) route();
      return;
    case 'open': return go('#/eq/' + encodeURIComponent(id));
    case 'back': return go('#/');
    case 'export': return go('#/export');
    case 'delQ': return clearItem(id);
    case 'clearEq': return clearItem(S.ed.qid);
    case 'save': return saveDraft();
    case 'exportAll': return doExport(unexported()); // 안 보낸 것만
    case 'exportSel': return doExport(S.queue.filter((x) => S.sel.has(x.id)));
    case 'download': return download(S.exports[Number(i)]);
    case 'mail': return mail(S.exports[Number(i)]);
    case 'copyMail': return copyMail();
    case 'view': return viewer(S.ed[k][Number(i)].url, k === 'photos' ? '사진' : '새 도면');
    case 'delImg': {
      const [x] = S.ed[k].splice(Number(i), 1);
      if (x) URL.revokeObjectURL(x.url);
      S.dirty = true;
      return k === 'photos' ? renderPhotos() : renderDrawings();
    }
    case 'addPt': {
      const kind = C.kindsFor(curEq().type)[0];
      S.ed.adding = { kind, no: C.suggestNo(curEq().tag, kind, allNos()), autoNo: true, nom: '', tmin: '', loc: '' };
      renderAddPt();
      return $('#apKind').focus();
    }
    case 'apCancel': S.ed.adding = null; return renderAddPt();
    case 'apOk': return confirmAddPt();
    case 'delPt': {
      S.ed.newPts = S.ed.newPts.filter((p) => p.id !== id);
      delete S.ed.vals[id];
      delete S.ed.ids['r' + id];
      S.dirty = true;
      return renderPoints();
    }
  }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') { S.q = t.value; return renderResults(); }
  if (t.id === 'edInspector') { if (S.ed) { S.ed.inspector = t.value; S.dirty = true; } return; }
  if (!S.ed) return;
  if (t.classList.contains('val')) {
    const pid = t.dataset.pid;
    S.ed.vals[pid] = { value: t.validity.badInput ? 'NaN' : t.value, nt: false };
    S.dirty = true;
    return renderResult(pid);
  }
  if (t.id === 'vText') { S.ed.text = t.value; S.dirty = true; return renderTextCount(); }
  if (t.id === 'apNo' && S.ed.adding) { S.ed.adding.no = t.value; S.ed.adding.autoNo = false; return; }
  if (['apNom', 'apTmin', 'apLoc'].includes(t.id) && S.ed.adding) {
    S.ed.adding[{ apNom: 'nom', apTmin: 'tmin', apLoc: 'loc' }[t.id]] = t.value;
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.file === 'base') { openBaseFile(t.files[0]); t.value = ''; return; }
  if (t.id === 'inspF') { S.inspF = t.value; return document.getElementById('eqResults') ? renderList() : renderExport(); }
  if (t.id === 'doneOnly') { S.doneOnly = t.checked; return renderList(); }
  if (t.id === 'selAll') { for (const x of visibleQueue()) (t.checked ? S.sel.add(x.id) : S.sel.delete(x.id)); return renderExport(); }
  if (t.classList.contains('qsel')) { t.checked ? S.sel.add(t.dataset.id) : S.sel.delete(t.dataset.id); return renderExport(); }
  if (!S.ed) return;
  if (t.dataset.file) { addFiles(t.dataset.file, t.files); t.value = ''; return; }
  if (t.dataset.nt) {
    const pid = t.dataset.nt;
    const inp = document.querySelector(`.val[data-pid="${CSS.escape(pid)}"]`);
    S.ed.vals[pid] = { value: t.checked ? '' : inp.value, nt: t.checked };
    inp.disabled = t.checked;
    if (t.checked) inp.value = '';
    S.dirty = true;
    return renderResult(pid);
  }
  if (t.id === 'mDate') {
    if (t.value > C.todayStr()) { toast('측정일은 미래일 수 없습니다'); t.value = S.ed.date; return; }
    S.ed.date = t.value;
    S.dirty = true;
    for (const pid of Object.keys(S.ed.vals)) renderResult(pid);
    return;
  }
  if (t.id === 'mMethod') { S.ed.method = t.value; S.dirty = true; return; }
  if (t.id === 'apKind' && S.ed.adding) {
    S.ed.adding.kind = t.value;
    if (S.ed.adding.autoNo) {
      S.ed.adding.no = C.suggestNo(curEq().tag, t.value, allNos());
      $('#apNo').value = S.ed.adding.no;
    }
  }
});

// ───────────────────────── 시작 준비 ─────────────────────────

async function startApp() {
  if (!S.D) {
    // 처음 열면 사이트에 올려 둔 기준 데이터를 자동으로 받는다
    app().innerHTML = '<div class="card empty muted">기준 데이터 받는 중…</div>';
    await checkSiteBase();
    route();
  } else {
    route();
    checkSiteBase(); // 더 새 파일이 올라와 있으면 바꿈
  }
  // 저장 공간이 꽉 차도 브라우저가 임의로 지우지 않게 요청
  navigator.storage?.persist?.().catch(() => {});
}

// ───────────────────────── 시작 ─────────────────────────

async function boot() {
  try {
    const [base, last, insp] = await Promise.all([
      db.getKV('base'), db.getKV('lastInspector'), db.getKV('inspector'), reloadQueue(),
    ]);
    if (base?.D) setBase(base.D, base.meta);
    S.lastInspector = last || insp || ''; // 예전 'inspector' 값은 기본값으로 이어 쓴다
  } catch (e) {
    toast('기기 저장소를 열 수 없습니다: ' + e.message);
  }
  renderBar();
  return startApp();
}

boot();

// 새 배포 알림: 대기 중인 새 서비스워커가 있으면 '새 버전 있음' 안내를 띄운다.
// 사용자가 누르면 새 버전을 켜고 한 번만 새로고침한다(입력 중인 내용을 임의로 날리지 않도록).
function showUpdateBanner(worker) {
  if (document.getElementById('upd')) return;
  const bar = document.createElement('div');
  bar.id = 'upd';
  bar.className = 'upd';
  bar.innerHTML = '<span>새 버전이 있습니다</span><button class="btn pri" type="button">지금 적용</button>';
  bar.querySelector('button').addEventListener('click', () => {
    try { worker.postMessage('SKIP_WAITING'); } catch { location.reload(); }
  });
  document.body.appendChild(bar);
}
if ('serviceWorker' in navigator) {
  // 처음 방문(옛 워커 없음)에는 새로고침하지 않는다. 옛 워커가 있던 페이지만 새 버전으로 한 번 새로고침한다
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    const watch = (w) => {
      if (w && navigator.serviceWorker.controller) showUpdateBanner(w);
    };
    watch(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed') watch(w); });
    });
    // 앱을 다시 켜거나 탭을 돌아올 때 새 배포가 있는지 확인한다
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}
