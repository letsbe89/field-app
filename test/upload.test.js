import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGas } from './gas-harness.js';
import { uploadZip, isUploadUrl } from '../src/upload.js';
import { buildExports } from '../src/exporter.js';

globalThis.navigator ??= { onLine: true };
// Node에는 FileReader가 없어 흉내
globalThis.FileReader ??= class {
  readAsDataURL(b) { b.arrayBuffer().then((a) => { this.result = 'data:x;base64,' + Buffer.from(a).toString('base64'); this.onload(); }); }
};

const zip = async () => (await buildExports([{
  id: 'q1', eqId: 'e1', label: 'PR-202', base: { dataVersion: 1, exportedAt: '' },
  draft: { eqId: 'e1', date: '2026-12-02', method: 'UT', text: '점검', vals: {}, newPts: [], photos: [], drawings: [], ids: { visit: 'fv1' } },
}], { now: new Date('2026-12-02T14:30:00+09:00') }))[0];

test('Apps Script: 정상 업로드는 폴더에 저장', async () => {
  const g = loadGas();
  const f = await zip();
  const data = Buffer.from(await f.blob.arrayBuffer()).toString('base64');
  const r = g.post({ code: 'secret', name: f.name, data, inspector: '홍길동', count: 1 });
  assert.equal(r.ok, true);
  assert.equal(g.saved[0].name, 'eims-field_20261202-1430_1eq.zip');
  assert.equal(g.saved[0].size, f.blob.size);
  assert.match(g.saved[0].desc, /설비 1기 · 점검자 홍길동/);
  assert.deepEqual(g.get(), { ok: true, app: 'eims-field-upload' });
});

test('Apps Script: 코드·이름·내용이 틀리면 거부', async () => {
  const g = loadGas();
  const f = await zip();
  const data = Buffer.from(await f.blob.arrayBuffer()).toString('base64');
  assert.match(g.post({ code: 'x', name: f.name, data }).error, /업로드 코드/);
  assert.match(g.post({ code: 'secret', name: '../evil.zip', data }).error, /이름/);
  assert.match(g.post({ code: 'secret', name: f.name, data: Buffer.from('hello').toString('base64') }).error, /ZIP/);
  assert.match(g.post({ code: 'secret', name: f.name, data: '' }).error, /크기/);
  assert.equal(g.post('not json').ok, false);
  assert.equal(g.saved.length, 0);
  assert.equal(loadGas({ code: '' }).post({ name: f.name, data }).ok, true); // 코드 비우면 누구나
});

test('앱 uploadZip → Apps Script 왕복', async () => {
  const g = loadGas();
  const f = await zip();
  const fakeFetch = async (url, opts) => {
    assert.equal(opts.headers['Content-Type'], 'text/plain;charset=utf-8'); // CORS 사전 요청 없는 단순 요청
    const out = g.post(opts.body);
    return { ok: true, status: 200, json: async () => out };
  };
  const url = 'https://script.google.com/macros/s/AKfycbTEST_123-abc/exec';
  assert.ok(isUploadUrl(url) && !isUploadUrl('https://evil.example.com/exec'));
  assert.ok(isUploadUrl('https://tlopudxkxdffjwovcjic.supabase.co/functions/v1/upload'));
  assert.ok(!isUploadUrl('https://evil.supabase.co/functions/v1/upload'));
  const r = await uploadZip(url, { code: 'secret', name: f.name, blob: f.blob, count: 1 }, fakeFetch);
  assert.equal(r.name, f.name);
  await assert.rejects(uploadZip(url, { code: 'bad', name: f.name, blob: f.blob }, fakeFetch), /업로드 코드/);
  await assert.rejects(uploadZip(url, { code: 'secret', name: f.name, blob: f.blob }, async () => { throw new TypeError('net'); }), (e) => e.offline === true);
});
