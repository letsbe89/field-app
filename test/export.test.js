import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExports, ZIP_LIMIT, MAIL_LIMIT } from '../src/exporter.js';
import { parseBase } from '../src/base.js';
import { checkZip, readZip } from '../scripts/check-zip.mjs';
import { makeSample } from '../scripts/sample-data.js';

const base = makeSample(50);
const jpeg = (size) => { const u = new Uint8Array(size); u[0] = 0xff; u[1] = 0xd8; return new Blob([u], { type: 'image/jpeg' }); };
const buf = async (blob) => Buffer.from(await blob.arrayBuffer());

function item(eq, { photos = 2, drawings = 1, size = 300000 } = {}) {
  const pts = base.points.filter((p) => p.eqId === eq.id);
  const p0 = pts[0];
  const np = 'fpn' + eq.id;
  return {
    id: 'q' + eq.id, eqId: eq.id, label: eq.tag, base: { dataVersion: base.dataVersion, exportedAt: base.exportedAt },
    draft: {
      eqId: eq.id, date: '2026-12-02', method: 'UT', text: '보온 하부 외면 부식 흔적',
      vals: {
        [p0.id]: { value: '12.6', nt: false, judge: '합격', no: p0.no },
        [np]: { value: '', nt: true, judge: '', no: eq.tag.replace(/[\s-]/g, '') + '-N-99' },
      },
      newPts: [{ id: np, eqId: eq.id, no: eq.tag.replace(/[\s-]/g, '') + '-N-99', kind: 'Nozzle', nom: 8, tmin: 5, loc: 'N4 하부' }],
      photos: Array.from({ length: photos }, () => ({ blob: jpeg(size) })),
      drawings: Array.from({ length: drawings }, (_, i) => ({ id: `fd${eq.id}x${i}`, blob: jpeg(size) })),
      ids: { visit: 'fv' + eq.id, ['r' + p0.id]: 'fr' + eq.id + 'a', ['r' + np]: 'fr' + eq.id + 'b' },
    },
  };
}

test('ZIP이 요청서 4장 규칙을 통과하고 파일명이 영문', async () => {
  const items = base.equipment.slice(0, 3).map((e) => item(e));
  const out = await buildExports(items, { inspector: '홍길동', app: '현장입력앱 1.0.0', now: new Date('2026-12-02T14:30:00+09:00') });
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'eims-field_20261202-1430_3eq.zip');
  const b = await buf(out[0].blob);
  assert.deepEqual(checkZip(b, base, '2026-12-02'), []);
  const m = JSON.parse(readZip(b).get('manifest.json'));
  assert.equal(m.baseDataVersion, 347);
  assert.equal(m.inspector, '홍길동');
  assert.equal(m.batches[0].visits[0].photos[0], `photos/fv${items[0].eqId}-01.jpg`);
  assert.equal(m.batches[0].records[1].value, null);
});

test('다시 내보내면 id가 모두 같다', async () => {
  const items = [item(base.equipment[0])];
  const ids = async () => {
    const [o] = await buildExports(items);
    const m = JSON.parse(readZip(await buf(o.blob)).get('manifest.json'));
    return JSON.stringify(m.batches.map((x) => [x.drawings, x.points, x.records, x.visits].flat().map((y) => y.id)));
  };
  assert.equal(await ids(), await ids());
});

test('25MB를 넘으면 설비 단위로 나눈다', async () => {
  const items = base.equipment.slice(0, 4).map((e) => item(e, { photos: 9, drawings: 1, size: 900000 })); // 설비당 약 9MB
  const out = await buildExports(items, { now: new Date('2026-12-02T14:30:00+09:00') });
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((o) => o.eqCount), [2, 2]);
  assert.match(out[0].name, /_2eq_1of2\.zip$/);
  for (const o of out) {
    assert.ok(o.blob.size <= ZIP_LIMIT);
    assert.deepEqual(checkZip(await buf(o.blob), base), []);
  }
});

test('메일 한 통(14MB) 한도로 설비 단위로 나눈다', async () => {
  const items = base.equipment.slice(0, 3).map((e) => item(e, { photos: 6, drawings: 1, size: 900000 })); // 설비당 약 6.3MB
  const out = await buildExports(items, { now: new Date('2026-12-02T14:30:00+09:00'), limit: MAIL_LIMIT });
  assert.deepEqual(out.map((o) => o.eqCount), [2, 1]);
  for (const o of out) {
    assert.ok(o.blob.size <= MAIL_LIMIT);
    assert.equal(o.oversize, false);
    assert.deepEqual(checkZip(await buf(o.blob), base), []);
  }
});

test('기준 데이터 읽기: 형식 확인·개수', () => {
  const { D, meta } = parseBase(JSON.stringify(base));
  assert.equal(D.eq.length, base.equipment.length);
  assert.equal(D.pts.length, base.points.length);
  assert.equal(meta.dataVersion, 347);
  assert.throws(() => parseBase('{"format":"x","version":1}'), /지원하지 않는/);
  assert.throws(() => parseBase('not json'), /JSON/);
});

test('포탈 전체 문서(state)도 열 수 있다: 공장·공정 계산, PTA2 숨김', async () => {
  const { stateToBase } = await import('../src/base.js');
  const state = {
    version: 512,
    data: {
      policy: { rlFactor: 0.5, cycle: {} },
      eq: [
        { id: 'e1', tag: '502-V-201', name: 'Drum', type: '압력용기', grade: 'A', unit: 'TA1', material: 'CS', drawings: [{ src: 'data:image/png;base64,AAAA' }], visits: [{ by: '123456' }] },
        { id: 'e2', tag: 'C-101', name: 'Hidden', type: '타워', grade: 'B', unit: '', material: 'SS' },
        { id: 'e3', tag: 'W-301', name: 'Tank', type: '기타', grade: 'C', unit: '', material: 'CS' },
      ],
      pts: [
        { id: 'p1', eqId: 'e1', no: '502V201-S-01', kind: 'Shell', tmin: 9.5, nom: 14, cycle: null, loc: '상부', access: 'Ground', baseDate: null, size: '2"' },
        { id: 'p2', eqId: 'e2', no: 'C101-S-01', kind: 'Shell', tmin: 5, nom: 8 },
      ],
      insp: [
        { id: 'r1', pointId: 'p1', date: '2022-05-12', value: 13.2, notTaken: false, judge: '합격', method: 'UT', source: '정기', photos: [3] },
        { id: 'r2', pointId: 'p2', date: '2022-05-12', value: 7, notTaken: false },
      ],
    },
  };
  const { D, meta } = parseBase(JSON.stringify(state));
  assert.equal(meta.fromPortal, true);
  assert.equal(meta.dataVersion, 512);
  assert.deepEqual(D.eq.map((e) => [e.tag, e.plant, e.process]), [['502-V-201', '1공장', 'TA1'], ['W-301', '3공장', 'OSBL3']]);
  assert.equal(D.pts.length, 1);
  assert.equal(D.insp.length, 1);
  // 사번·사진 등 개인정보·대용량 필드는 남기지 않는다
  const b = JSON.stringify(stateToBase(state));
  assert.ok(!b.includes('123456') && !b.includes('base64'));
});

test('kstIso: 기기 시간대와 상관없이 +09:00 한국 시각', async () => {
  const { kstIso } = await import('../src/exporter.js');
  assert.equal(kstIso(new Date('2026-12-02T05:30:00Z')), '2026-12-02T14:30:00+09:00');
  assert.equal(kstIso(new Date('2026-12-31T20:00:00Z')), '2027-01-01T05:00:00+09:00');
});

test('ensureIds: 빠진 id만 채우고, 다시 불러도 같은 id를 쓴다', async () => {
  const { ensureIds } = await import('../src/exporter.js');
  const it = { eqId: 'e1', draft: { eqId: 'e1', text: '점검', photos: [], drawings: [], newPts: [],
    vals: { pA: { value: '5', nt: false }, pB: { value: '', nt: true } }, ids: {} } };
  let n = 0;
  const mint = (p) => p + 'T' + (++n) + 'x'.repeat(12);
  assert.equal(ensureIds(it, mint), true);
  assert.ok(it.id && it.draft.ids.visit);
  assert.ok(it.draft.ids.rpA && it.draft.ids.rpB, '미측정(nt) 기록에도 id가 있다');
  const first = { ...it.draft.ids, id: it.id };
  assert.equal(ensureIds(it, mint), false, '이미 있으면 바꾸지 않는다');
  assert.deepEqual({ ...it.draft.ids, id: it.id }, first);
});

test('itemToBatch: 기존 포인트 id는 기준 데이터 값 그대로, 미측정 기록도 id 포함', async () => {
  const { buildExports: be, ensureIds } = await import('../src/exporter.js');
  const it = { id: 'q1', eqId: 'emx2ydzlawz0r', label: 'AD-561A', base: { dataVersion: 1, exportedAt: 'x' }, inspector: '홍길동',
    draft: { eqId: 'emx2ydzlawz0r', date: '2026-12-02', method: 'UT', text: '', photos: [], drawings: [], newPts: [],
      vals: { pmx2ydzla27rw: { value: '7.05', nt: false, judge: '', no: 'AD561A-S-01' }, pmx2ydzlaj790: { value: '', nt: true, judge: '', no: 'AD561A-H-01' } }, ids: {} } };
  ensureIds(it);
  const out = await be([it], { now: new Date('2026-12-02T14:30:00+09:00') });
  const z = Buffer.from(await out[0].blob.arrayBuffer()).toString('latin1');
  assert.ok(z.includes('pmx2ydzla27rw') && z.includes('pmx2ydzlaj790'));
  assert.ok(z.includes('"createdAt": "2026-12-02T14:30:00+09:00"'));
});
