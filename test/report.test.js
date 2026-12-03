import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReportModel, worstJudge, makePdf, JUDGE_VIEW } from '../src/report.js';

const ptById = new Map([
  ['p1', { id: 'p1', no: 'PT-01', kind: 'Shell', nom: 7.11, tmin: 3.5, loc: '' }],
  ['p2', { id: 'p2', no: 'PT-02', kind: 'Shell', nom: 7.11, tmin: 3.5, loc: '웰드 부근' }],
  ['p3', { id: 'p3', no: 'PT-03', kind: 'Shell', nom: 7.11, tmin: 3.5, loc: '' }],
]);
const item = {
  label: '6"-P-1203-A1A', inspector: '홍길동',
  draft: {
    date: '2026-12-02', newPts: [], drawings: [], photos: [],
    vals: {
      p1: { value: '7.05', nt: false, judge: '합격', no: 'PT-01' },
      p2: { value: '4.10', nt: false, judge: '관찰', no: 'PT-02' },
      p3: { value: '3.20', nt: false, judge: '불합격', no: 'PT-03' },
    },
  },
};

test('worstJudge: 가장 나쁜 판정, 모두 없으면 미판정', () => {
  assert.equal(worstJudge(['합격', '관찰']), '관찰');
  assert.equal(worstJudge(['합격', '불합격', '관찰']), '불합격');
  assert.equal(worstJudge(['', '']), '');
});

test('buildReportModel: 화면 예시와 같은 요약값 (최소 3.20mm, 감육률 55.0%, 여유 -0.30mm, 교체 검토)', () => {
  const m = buildReportModel({ item, eq: { tag: 'PR-202', name: 'Reactor', plant: '1공장', process: 'PTA1', material: 'A106 Gr.B' }, ptsOfEq: [{}, {}, {}], ptById });
  assert.equal(m.summary.minValue, 3.2);
  assert.equal(m.summary.minTmin, 3.5);
  assert.ok(Math.abs(m.summary.maxRate - 55.0) < 0.05);
  assert.ok(Math.abs(m.summary.margin - -0.3) < 1e-9);
  assert.equal(m.summary.overall, '불합격');
  assert.equal(m.header.points, '3/3점');
  assert.equal(m.header.material, 'A106 Gr.B');
  assert.equal(m.inspector, '홍길동');
  assert.equal(m.rows[0].no, 'PT-01');
  assert.ok(Math.abs(m.rows[1].rate - 42.3) < 0.05); // 4.10 → 42.3%
});

test('buildReportModel: 기준 데이터가 없으면 값 대신 null·미판정', () => {
  const bare = new Map([['p1', { id: 'p1', no: 'PT-01', kind: 'Shell', nom: null, tmin: null }]]);
  const it = { label: 'X', draft: { date: '2026-12-02', newPts: [], drawings: [], photos: [], vals: { p1: { value: '5', nt: false, judge: '', no: 'PT-01' } } } };
  const m = buildReportModel({ item: it, eq: { tag: 'X' }, ptsOfEq: [{}], ptById: bare });
  assert.equal(m.summary.maxRate, null);
  assert.equal(m.summary.margin, null);
  assert.equal(m.header.nom, null);
  assert.equal(m.summary.overall, '');
  assert.equal(JUDGE_VIEW[''].label, '미판정');
});

test('buildReportModel: 측정 안 함(nt) 포인트는 표에만 나오고 요약에서는 빠진다', () => {
  const it = { label: 'X', draft: { date: '2026-12-02', newPts: [], drawings: [], photos: [], vals: {
    p1: { value: '', nt: true, judge: '', no: 'PT-01' },
    p2: { value: '6', nt: false, judge: '합격', no: 'PT-02' },
  } } };
  const m = buildReportModel({ item: it, eq: { tag: 'X' }, ptsOfEq: [{}, {}], ptById });
  assert.equal(m.rows.length, 2);
  assert.equal(m.summary.measuredCount, 1);
  assert.equal(m.summary.minValue, 6);
  assert.equal(m.summary.overall, '합격');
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
