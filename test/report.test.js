import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInspectionModel, worstJudge, makePdf, JUDGE_VIEW } from '../src/report.js';

const policy = { rlFactor: 0.5, cycle: { 압력용기: { A: 36, B: 72, C: null } } };
const eq = { tag: 'AD-561A', name: 'CATION EXCHANGER', plant: '2공장', process: 'OSBL2', type: '압력용기', grade: 'B', material: 'SB42' };
const ptById = new Map([
  ['p1', { id: 'p1', eqId: 'e1', no: 'PT-01', kind: 'Shell', nom: null, tmin: 3.5, loc: '' }],
  ['p2', { id: 'p2', eqId: 'e1', no: 'PT-02', kind: 'Head', nom: null, tmin: null, loc: '웰드 부근' }],
  ['p3', { id: 'p3', eqId: 'e1', no: 'PT-03', kind: 'Shell', nom: null, tmin: 3.5, loc: '' }],
]);
const ptsOfEq = [...ptById.values()];
const inspByPt = new Map([
  ['p1', [{ pointId: 'p1', date: '2024-12-02', value: 7.2, notTaken: false }]],
]);
const draft = (vals, extra = {}) => ({
  date: '2026-12-02', method: 'UT', newPts: [], drawings: [], photos: [], text: '', vals, ...extra,
});
const base = (vals, extra) => ({ label: 'AD-561A', inspector: '홍길동', draft: draft(vals, extra) });
const build = (item, opts = {}) => buildInspectionModel({
  item, eq, ptsOfEq, ptById, policy, inspByPt, today: '2026-12-03', ...opts,
});

test('worstJudge: 가장 나쁜 판정, 모두 없으면 미판정', () => {
  assert.equal(worstJudge(['합격', '관찰']), '관찰');
  assert.equal(worstJudge(['합격', '불합격', '관찰']), '불합격');
  assert.equal(worstJudge(['', '']), '');
});

test('buildInspectionModel: 이전 측정이 있으면 이전값·부식율·다음 검사일을 계산한다', () => {
  const m = build(base({
    p1: { value: '7.05', nt: false, judge: '합격', no: 'PT-01' },
  }));
  assert.equal(m.title, '설비 검사 결과');
  assert.equal(m.tag, 'AD-561A');
  assert.equal(m.inspector, '홍길동');
  const r = m.rows[0];
  assert.equal(r.prev.value, 7.2);
  assert.equal(r.prev.date, '2024-12-02');
  // 2년간 0.15mm 감소 → 0.075 mm/년
  assert.ok(Math.abs(r.rate - 0.075) < 0.001); // 약 2년간 0.15mm 감소
  assert.ok(r.rl > 40);
  // 검사 주기 B = 72개월, 잔여수명 기준보다 길어서 주기 적용
  assert.equal(r.next, '2032-12-02');
  assert.equal(r.judge, '합격');
  assert.equal(m.overall, '합격');
});

test('buildInspectionModel: 이력이 없으면 이전값·부식율은 비운다', () => {
  const m = build(base({
    p3: { value: '6.0', nt: false, judge: '', no: 'PT-03' },
  }));
  const r = m.rows[0];
  assert.equal(r.prev, null);
  assert.equal(r.rate, null);
  assert.equal(r.rl, null);
  assert.equal(r.next, '2032-12-02'); // 주기만으로 계산 (2026-12-02 + 72개월)
  assert.equal(m.overall, '');
  assert.equal(m.cards[3].value, '미판정');
});

test('buildInspectionModel: 기준 최소두께가 없으면 판정은 미판정, 여유는 비운다', () => {
  const m = build(base({
    p2: { value: '5', nt: false, judge: '', no: 'PT-02' },
  }));
  const r = m.rows[0];
  assert.equal(r.tmin, null);
  assert.equal(r.margin, null);
  assert.equal(r.judge, '');
  assert.equal(JUDGE_VIEW[''].label, '미판정');
});

test('buildInspectionModel: 측정 안 함(nt) 포인트는 표에만 나오고 요약에서는 빠진다', () => {
  const m = build(base({
    p1: { value: '', nt: true, judge: '', no: 'PT-01' },
    p3: { value: '6', nt: false, judge: '합격', no: 'PT-03' },
  }));
  assert.equal(m.rows.length, 2);
  assert.equal(m.cards[0].value, '1/3점');
  assert.equal(m.cards[0].sub, '측정 안 함 1점');
  assert.equal(m.cards[1].value, '6.00 mm');
  assert.equal(m.overall, '합격');
});

test('buildInspectionModel: 최소 측정 두께와 종합은 가장 나쁜 값/판정을 따른다', () => {
  const m = build(base({
    p1: { value: '3.2', nt: false, judge: '불합격', no: 'PT-01' },
    p3: { value: '6', nt: false, judge: '합격', no: 'PT-03' },
  }));
  assert.equal(m.cards[1].value, '3.20 mm');
  assert.match(m.cards[1].sub, /PT-01/);
  assert.equal(m.overall, '불합격');
  assert.equal(m.cards[3].value, '교체 검토');
});

test('buildInspectionModel: 기본 정보는 값이 있는 것만 넣는다', () => {
  const m = build(base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } }), {});
  const labels = m.info.map(([l]) => l);
  assert.ok(labels.includes('설비번호'));
  assert.ok(labels.includes('재질'));
  assert.ok(!labels.includes('라인번호'));
  assert.ok(!labels.includes('구경·스케줄'));
  assert.ok(!labels.includes('방향'));
  const noMat = buildInspectionModel({
    item: base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } }), eq: { ...eq, material: '' },
    ptsOfEq, ptById, policy, inspByPt, today: '2026-12-03',
  });
  assert.ok(!noMat.info.some(([l]) => l === '재질'));
});

test('buildInspectionModel: 육안 점검 글이 없으면 visual은 빈 값', () => {
  const m = build(base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } }, { text: '  ' }));
  assert.equal(m.visual, '');
  assert.equal(m.cards[2].value, '-');
  const m2 = build(base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } }, { text: '부식 흔적 없음' }));
  assert.equal(m2.visual, '부식 흔적 없음');
  assert.equal(m2.cards[2].value, '기록 있음');
});

test('makePdf: PDF 구조가 맞다 (xref 위치가 실제 객체 위치와 같음)', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = makePdf(jpeg, 1600, 2000);
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.endsWith('%%EOF\n'));
  const start = Number(text.match(/startxref\n(\d+)\n/)[1]);
  assert.ok(text.slice(start).startsWith('xref\n0 6\n'));
  const lines = text.slice(start).split('\n');
  for (let n = 1; n <= 5; n++) {
    const off = Number(lines[2 + n].slice(0, 10));
    assert.ok(text.slice(off).startsWith(`${n} 0 obj`), `object ${n} at ${off}`);
  }
  assert.ok(text.includes('/Filter /DCTDecode'));
});

test('buildInspectionModel: 점검자가 없는 입력은 "미지정"으로 나온다', () => {
  const item = base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } });
  delete item.inspector;
  assert.equal(build(item).inspector, '미지정');
  assert.equal(build(base({ p3: { value: '6', nt: false, judge: '', no: 'PT-03' } })).inspector, '홍길동');
});
