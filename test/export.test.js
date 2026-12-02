import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExports, ZIP_LIMIT } from '../src/exporter.js';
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
  const out = await buildExports(items, { inspector: '홍길동', app: '현장입력앱 1.0.0', now: new Date(2026, 11, 2, 14, 30) });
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
  const out = await buildExports(items, { now: new Date(2026, 11, 2, 14, 30) });
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((o) => o.eqCount), [2, 2]);
  assert.match(out[0].name, /_2eq_1of2\.zip$/);
  for (const o of out) {
    assert.ok(o.blob.size <= ZIP_LIMIT);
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
