// 계산 규칙 — 포탈과 같아야 한다. 요청서 5장, 날짜는 6-1.
// 브라우저·Node 양쪽에서 쓰므로 DOM·import.meta를 쓰지 않는다.

const DAY = 86400000;
export const MONTH_DAYS = 30.44;

/** 기기 로컬 날짜 YYYY-MM-DD (toISOString은 UTC라 한국 오전 9시 전에 전날이 됨) */
export function todayStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 기기 로컬 시각을 시간대 오프셋을 붙인 ISO 8601로 (한국이면 +09:00) */
export function isoLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${todayStr(d)}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = dayNum(s);
  return Number.isFinite(t) && fromDayNum(t) === s;
}

/** 날짜 문자열 → UTC 자정 ms (시간대 영향 없이 날짜 차이 계산) */
function dayNum(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
function fromDayNum(t) {
  return new Date(t).toISOString().slice(0, 10);
}

export const yearsBetween = (a, b) => (dayNum(b) - dayNum(a)) / DAY / 365.25;

/** 날짜 + m개월 (1개월 = 30.44일 근사) */
export function addMonths(date, m) {
  return fromDayNum(dayNum(date) + Math.round(m * MONTH_DAYS) * DAY);
}

/** null/''/숫자 아님 → null */
export function num(x) {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
}

/** 검사주기(개월). null = 정기 주기 없음 */
export function pCycle(p, eq, policy) {
  const own = num(p?.cycle);
  if (own !== null) return own;
  const byType = policy?.cycle?.[eq?.type];
  if (byType && Object.prototype.hasOwnProperty.call(byType, eq?.grade)) {
    return num(byType[eq.grade]); // null이면 정기 주기 없음
  }
  return 48;
}

/** 측정 이력(notTaken 아님, 값 있음) 날짜 오름차순 */
export function history(records) {
  return (records || [])
    .filter((r) => !r.notTaken && num(r.value) !== null && isDate(r.date))
    .map((r) => ({ date: r.date, value: num(r.value) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * 부식율·잔여수명·차기검사일
 * @returns {{last, rate, rl, next, cycle}}  rate mm/년, rl 년, next YYYY-MM-DD|null
 */
export function analyze(p, eq, policy, records, today = todayStr()) {
  const h = history(records);
  const cycle = pCycle(p, eq, policy);
  if (h.length === 0) {
    return { last: null, rate: null, rl: null, cycle, next: cycle === null ? null : (isDate(p?.baseDate) ? p.baseDate : today) };
  }
  const L = h[h.length - 1];
  let rate = null;
  if (h.length >= 2) {
    const P = h[h.length - 2];
    const F = h[0];
    const cand = [0];
    const ys = yearsBetween(P.date, L.date);
    if (ys > 0) cand.push((P.value - L.value) / ys);
    const yl = yearsBetween(F.date, L.date);
    if (yl > 0) cand.push((F.value - L.value) / yl);
    rate = Math.max(...cand);
  }
  const tmin = num(p?.tmin);
  const rl = rate !== null && rate > 0 && tmin !== null ? (L.value - tmin) / rate : null;
  const rlFactor = num(policy?.rlFactor) ?? 0.5;
  let m = cycle;
  if (rl !== null) {
    const byRl = Math.max(0, rl) * 12 * rlFactor;
    m = m === null ? byRl : Math.min(m, byRl);
  }
  return { last: L, rate, rl, cycle, next: m === null ? null : addMonths(L.date, m) };
}

/** 입력 미리보기: 측정일 이전 이력 + 이번 값 */
export function preview(p, eq, policy, records, date, value, today) {
  const before = (records || []).filter((r) => r.date < date);
  const a = analyze(p, eq, policy, [...before, { date, value, notTaken: false }], today);
  return { ...a, judge: judge(value, p?.tmin, a.rl) };
}

/** 판정(현장 입력). '' = 미판정 */
export function judge(value, tmin, rl) {
  const t = num(tmin);
  const v = num(value);
  if (t === null || v === null) return '';
  if (v <= t || (rl !== null && rl < 2)) return '불합격';
  if (rl !== null && rl < 5) return '관찰';
  return '합격';
}

/** 상태 점 색 */
export function rlLevel(rl) {
  if (rl === null || rl === undefined) return 'none';
  if (rl < 2) return 'bad';
  if (rl < 5) return 'warn';
  return 'ok';
}

// ── 측정포인트 종류·번호 (5-4) ──
export const KIND_CODE = {
  Shell: 'S', Head: 'H', Nozzle: 'N', Channel: 'C', Boot: 'B', Skirt: 'K',
  'Radiant Tube': 'RT', 'Convection Tube': 'CT', Casing: 'CS', Stack: 'ST', Burner: 'BN', 기타: 'X',
};

export function kindsFor(type) {
  if (type === '열교환기') return ['Shell', 'Channel', 'Head', 'Nozzle', '기타'];
  if (['압력용기', '반응기', '타워'].includes(type)) return ['Shell', 'Head', 'Nozzle', 'Boot', 'Skirt', '기타'];
  if (type === '가열로') return ['Radiant Tube', 'Convection Tube', 'Casing', 'Stack', 'Burner', '기타'];
  return ['Shell', 'Head', 'Nozzle', '기타'];
}

/** 포인트번호 제안. existingNos: 문서 전체(+이번에 추가한) 번호 */
export function suggestNo(tag, kind, existingNos) {
  const prefix = `${String(tag || '').replace(/[\s-]/g, '')}-${KIND_CODE[kind] || 'X'}-`;
  const lower = new Set([...existingNos].map((n) => String(n).toLowerCase()));
  const pl = prefix.toLowerCase();
  let max = 0;
  for (const n of lower) {
    if (!n.startsWith(pl)) continue;
    const rest = n.slice(pl.length);
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest));
  }
  let i = max + 1;
  while (lower.has(`${pl}${String(i).padStart(2, '0')}`)) i++;
  return `${prefix}${String(i).padStart(2, '0')}`;
}
