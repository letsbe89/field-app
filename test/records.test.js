import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/records.js';

const blob = (t) => ({ t, size: t.length }); // 테스트용 가짜 사진

const local = (id, eqId, extra = {}) => ({
  id, eqId, label: eqId, sub: '', savedAt: '', exportedAt: '', base: {}, rev: 1,
  draft: { eqId, date: '2026-12-03', method: 'UT', vals: {}, newPts: [], text: '', photos: [], drawings: [], ids: {} },
  ...extra,
});

test('isRecordsUrl: 지정한 Supabase 함수 주소만 허용', () => {
  assert.ok(R.isRecordsUrl('https://tlopudxkxdffjwovcjic.supabase.co/functions/v1/records'));
  assert.ok(!R.isRecordsUrl('https://evil.example.com/functions/v1/records'));
  assert.ok(!R.isRecordsUrl('https://tlopudxkxdffjwovcjic.supabase.co/functions/v1/upload'));
});

test('toRemote: 사진 blob과 기기 전용 값은 빼고 주소(key)만 보낸다', () => {
  const it = local('q1', 'EQ-1', { dirty: true, rev: 3, serverUpdatedAt: 'x' });
  it.draft.photos = [{ blob: blob('a'), key: 'EQ-1/p1.jpg' }];
  it.draft.drawings = [{ id: 'fd1', blob: blob('b'), key: 'EQ-1/d1.jpg' }];
  const r = R.toRemote(it);
  assert.equal(r.dirty, undefined);
  assert.equal(r.rev, undefined);
  assert.equal(r.serverUpdatedAt, undefined);
  assert.deepEqual(r.draft.photos, [{ key: 'EQ-1/p1.jpg' }]);
  assert.deepEqual(r.draft.drawings, [{ id: 'fd1', key: 'EQ-1/d1.jpg' }]);
  assert.equal(JSON.stringify(r).includes('"blob"'), false);
});

test('fromRemote: 같은 주소의 사진은 기기에 받아 둔 blob을 유지한다', () => {
  const prev = local('q1', 'EQ-1', { rev: 2 });
  prev.draft.photos = [{ key: 'EQ-1/p1.jpg', blob: blob('keep') }];
  const remote = {
    eqId: 'EQ-1', id: 'q1', updatedAt: 'T2',
    data: { ...R.toRemote(prev) },
  };
  const got = R.fromRemote(remote, prev);
  assert.equal(got.dirty, false);
  assert.equal(got.serverUpdatedAt, 'T2');
  assert.equal(got.rev, 2);
  assert.equal(got.draft.photos[0].blob.t, 'keep');
});

test('mergeRemote: 아직 안 보낸 내 입력은 건드리지 않는다', () => {
  const mine = local('q1', 'EQ-1', { dirty: true });
  const { put, remove } = R.mergeRemote([mine], [{ eqId: 'EQ-1', id: 'q1', updatedAt: 'T9', data: { ...R.toRemote(mine) } }]);
  assert.deepEqual(put, []);
  assert.deepEqual(remove, []);
});

test('mergeRemote: 서버에서 지워진 깨끗한 입력은 기기에서도 지운다', () => {
  const clean = local('q1', 'EQ-1', { dirty: false, serverUpdatedAt: 'T1' });
  const { remove } = R.mergeRemote([clean], []);
  assert.deepEqual(remove, ['q1']);
});

test('mergeRemote: 서버가 더 새로운 입력은 받아 오고, 새로 생긴 설비도 추가한다', () => {
  const clean = local('q1', 'EQ-1', { dirty: false, serverUpdatedAt: 'T1' });
  const remote = [
    { eqId: 'EQ-1', id: 'q1', updatedAt: 'T2', data: { ...R.toRemote(clean), label: 'EQ-1(수정)' } },
    { eqId: 'EQ-2', id: 'q9', updatedAt: 'T3', data: { ...R.toRemote(local('q9', 'EQ-2')) } },
  ];
  const { put, remove } = R.mergeRemote([clean], remote);
  assert.deepEqual(remove, []);
  assert.equal(put.length, 2);
  assert.equal(put[0].label, 'EQ-1(수정)');
  assert.equal(put[1].eqId, 'EQ-2');
});

test('mergeRemote: 이 기기에서 지운 설비는 서버에 남아 있어도 다시 받지 않는다', () => {
  const remote = [{ eqId: 'EQ-3', id: 'q3', updatedAt: 'T1', data: { ...R.toRemote(local('q3', 'EQ-3')) } }];
  const { put } = R.mergeRemote([], remote, new Set(['EQ-3']));
  assert.deepEqual(put, []);
});

test('mergeRemote: 같은 설비의 입력 번호가 바뀌면 옛 번호는 지운다', () => {
  const clean = local('old', 'EQ-1', { dirty: false, serverUpdatedAt: 'T1' });
  const remote = [{ eqId: 'EQ-1', id: 'new', updatedAt: 'T1', data: { ...R.toRemote(local('new', 'EQ-1')) } }];
  const { put, remove } = R.mergeRemote([clean], remote);
  assert.deepEqual(remove, ['old']);
  assert.equal(put[0].id, 'new');
});

test('newImageKey: 서버가 허용하는 형식', () => {
  const re = /^[A-Za-z0-9_-]{1,80}\/[A-Za-z0-9_-]{1,80}\.jpg$/;
  assert.match(R.newImageKey('502-V-201/A B'), re);
  assert.match(R.newImageKey('한글설비'), re);
  assert.notEqual(R.newImageKey('EQ-1'), R.newImageKey('EQ-1'));
});

test('checkEntry: 입장 코드가 틀리면 서버 메시지와 auth 표시를 받는다', async () => {
  const fake = async () => ({
    ok: true, status: 200,
    headers: { get: () => 'application/json; charset=utf-8' },
    json: async () => ({ ok: false, auth: true, error: '입장 코드가 맞지 않습니다' }),
  });
  await assert.rejects(R.checkEntry('https://x.supabase.co/functions/v1/records', 'wrong', fake), (e) => {
    assert.equal(e.message, '입장 코드가 맞지 않습니다');
    assert.equal(e.auth, true);
    return true;
  });
});

test('checkEntry: 연결이 끊기면 offline 표시를 받는다', async () => {
  const fake = async () => { throw new TypeError('network'); };
  await assert.rejects(R.checkEntry('https://x.supabase.co/functions/v1/records', 'c', fake), (e) => e.offline === true);
});
