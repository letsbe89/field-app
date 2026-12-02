import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/calc.js';

const policy = { rlFactor: 0.5, cycle: { 열교환기: { A: 36, B: 48, C: null } } };
const eqA = { type: '열교환기', grade: 'A', tag: '502-V-201' };

test('pCycle: 개별 주기 > 정책 > 48, 정책 null은 주기 없음', () => {
  assert.equal(C.pCycle({ cycle: 24 }, eqA, policy), 24);
  assert.equal(C.pCycle({ cycle: null }, eqA, policy), 36);
  assert.equal(C.pCycle({}, { type: '열교환기', grade: 'C' }, policy), null);
  assert.equal(C.pCycle({}, { type: '가열로', grade: 'A' }, policy), 48);
});

test('analyze: 이력 없음', () => {
  assert.deepEqual(C.analyze({ baseDate: '2025-01-01' }, eqA, policy, [], '2026-11-30').next, '2025-01-01');
  assert.equal(C.analyze({}, eqA, policy, [], '2026-11-30').next, '2026-11-30');
  assert.equal(C.analyze({}, { type: '열교환기', grade: 'C' }, policy, [], '2026-11-30').next, null);
});

test('analyze: 1건이면 부식율 없음, 주기대로', () => {
  const a = C.analyze({ tmin: 9.5 }, eqA, policy, [{ date: '2022-05-12', value: 13.2 }]);
  assert.equal(a.rate, null);
  assert.equal(a.rl, null);
  assert.equal(a.next, C.addMonths('2022-05-12', 36));
});

test('analyze: 부식율 = max(단기, 장기), 잔여수명, 차기', () => {
  const recs = [
    { date: '2014-01-01', value: 14 },
    { date: '2018-01-01', value: 13 },
    { date: '2022-01-01', value: 11, notTaken: false },
    { date: '2023-01-01', value: null, notTaken: true },
  ];
  const a = C.analyze({ tmin: 9 }, eqA, policy, recs);
  const ys = C.yearsBetween('2018-01-01', '2022-01-01');
  assert.ok(Math.abs(a.rate - 2 / ys) < 1e-9); // 단기 0.5 > 장기 0.375
  assert.ok(Math.abs(a.rl - 2 / a.rate) < 1e-9);
  // rl ≈ 4년 → 4*12*0.5 = 24개월 < 36
  assert.equal(a.next, C.addMonths('2022-01-01', a.rl * 12 * 0.5));
});

test('judge', () => {
  assert.equal(C.judge(10, null, null), '');
  assert.equal(C.judge(9, 9, 10), '불합격');
  assert.equal(C.judge(12, 9, 1.5), '불합격');
  assert.equal(C.judge(12, 9, 4), '관찰');
  assert.equal(C.judge(12, 9, null), '합격');
  assert.equal(C.judge(12, 9, 8), '합격');
});

test('preview는 측정일 이전 이력만 쓴다', () => {
  const recs = [{ date: '2020-01-01', value: 12 }, { date: '2027-01-01', value: 1 }];
  const p = C.preview({ tmin: 9 }, eqA, policy, recs, '2024-01-01', 11);
  assert.ok(p.rate > 0 && p.rate < 0.3);
  assert.equal(p.judge, '합격');
});

test('suggestNo', () => {
  assert.equal(C.suggestNo('502-V-201', 'Nozzle', []), '502V201-N-01');
  assert.equal(C.suggestNo('502-V-201', 'Nozzle', ['502v201-n-01', '502V201-N-03']), '502V201-N-04');
  assert.equal(C.suggestNo('502 V 201', 'Radiant Tube', ['502V201-RT-01']), '502V201-RT-02');
});

test('todayStr는 로컬 날짜', () => {
  assert.equal(C.todayStr(new Date(2026, 10, 30, 1, 0)), '2026-11-30');
  assert.ok(C.isDate('2026-02-28') && !C.isDate('2026-02-30'));
});

test('isoLocal은 로컬 시각 + 오프셋', () => {
  const s = C.isoLocal(new Date(2026, 11, 2, 8, 5, 9));
  assert.match(s, /^2026-12-02T08:05:09[+-]\d{2}:\d{2}$/);
});
