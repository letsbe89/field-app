// 서버 입력 저장(Supabase Edge Function `records`) 호출 + 기기 저장 형식과 서버 형식 사이 변환
// 입장 코드는 요청마다 보내서 서버가 확인한다.
import { blobToBase64 } from './upload.js';

export const isRecordsUrl = (u) => /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/records$/.test(String(u || ''));

/** 서버 응답 처리. 네트워크 실패는 e.offline, 입장 코드 오류는 e.auth */
async function call(f, url, init) {
  let res;
  try {
    res = await f(url, init);
  } catch {
    const e = new Error(globalThis.navigator?.onLine === false ? '오프라인입니다' : '서버에 연결하지 못했습니다');
    e.offline = true;
    throw e;
  }
  const type = res.headers?.get?.('content-type') || '';
  if (type.includes('application/json')) {
    const j = await res.json().catch(() => null);
    if (!j) throw new Error(`서버 응답 오류 (${res.status})`);
    if (!j.ok) {
      const e = new Error(j.error || '실패했습니다');
      e.auth = !!j.auth;
      throw e;
    }
    return j;
  }
  if (!res.ok) throw new Error(`서버 응답 오류 (${res.status})`);
  return res;
}

const qs = (params) => Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
// 본문은 text/plain으로 보내 브라우저의 사전 요청(CORS preflight)을 피한다
const post = (f, url, body) =>
  call(f, url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), cache: 'no-store' });

export async function checkEntry(url, code, f = fetch) {
  await call(f, `${url}?${qs({ action: 'check', code })}`, { cache: 'no-store' });
}

export async function listRecords(url, code, f = fetch) {
  return (await call(f, `${url}?${qs({ action: 'list', code })}`, { cache: 'no-store' })).items || [];
}

export async function saveRecord(url, code, item, f = fetch) {
  return (await post(f, url, { action: 'save', code, item })).updatedAt;
}

export async function deleteRecord(url, code, eqId, f = fetch) {
  await post(f, url, { action: 'delete', code, eqId });
}

export async function putImage(url, code, key, blob, f = fetch) {
  const data = await blobToBase64(blob);
  await post(f, url, { action: 'image', code, key, data });
}

export async function getImage(url, code, key, f = fetch) {
  const res = await call(f, `${url}?${qs({ action: 'image', key, code })}`, { cache: 'no-store' });
  return res.blob();
}

/** 사진·도면 저장 주소. 설비 번호에서 안전한 글자만 골라 쓴다 */
export function newImageKey(eqId) {
  const seg = String(eqId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'eq';
  const r = globalThis.crypto?.randomUUID
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${seg}/${r}.jpg`;
}

/** 아직 서버에 보내지 않은 입력인가 (기존 기기 데이터는 dirty가 없으므로 보낼 것으로 본다) */
export const isDirty = (it) => it.dirty !== false;

/** 기기 입력 → 서버 형식. blob과 기기 전용 값은 빼고, 사진은 주소(key)만 보낸다 */
export function toRemote(item) {
  const { dirty, serverUpdatedAt, rev, ...rest } = item;
  const d = item.draft;
  return {
    ...rest,
    draft: {
      ...d,
      photos: d.photos.map((p) => ({ key: p.key })),
      drawings: d.drawings.map((x) => ({ id: x.id, key: x.key })),
    },
  };
}

/** 서버 기록 → 기기 저장 형식. 이미 받아 둔 사진 blob은 같은 주소일 때 그대로 쓴다 */
export function fromRemote(remote, local) {
  const have = new Map();
  for (const x of [...(local?.draft?.photos || []), ...(local?.draft?.drawings || [])]) {
    if (x.key && x.blob) have.set(x.key, x.blob);
  }
  const d = remote.data.draft;
  return {
    ...remote.data,
    id: remote.id,
    eqId: remote.eqId,
    rev: local?.rev || 0,
    dirty: false,
    serverUpdatedAt: remote.updatedAt,
    draft: {
      ...d,
      photos: (d.photos || []).map((p) => ({ key: p.key, blob: have.get(p.key) })),
      drawings: (d.drawings || []).map((x) => ({ id: x.id, key: x.key, blob: have.get(x.key) })),
    },
  };
}

/**
 * 기기 목록과 서버 목록을 맞춘다.
 * - 아직 못 보낸 내 입력은 그대로 둔다(나중에 보냄)
 * - 서버에 없어진 입력은 기기에서도 지운다(다른 사람이 지움)
 * - 서버가 더 새로운 입력은 받아 온다
 * - 방금 내가 지운 설비(pendingDeletes)는 다시 받지 않는다
 * @returns {{put: object[], remove: string[]}}
 */
export function mergeRemote(local, remote, pendingDeletes = new Set()) {
  const remoteByEq = new Map(remote.map((r) => [r.eqId, r]));
  const localByEq = new Map(local.map((i) => [i.eqId, i]));
  const put = [];
  const remove = [];
  for (const it of local) {
    if (isDirty(it)) continue;
    const r = remoteByEq.get(it.eqId);
    if (!r) {
      remove.push(it.id);
      continue;
    }
    if (r.updatedAt !== it.serverUpdatedAt || r.id !== it.id) {
      if (r.id !== it.id) remove.push(it.id);
      put.push(fromRemote(r, it));
    }
  }
  for (const r of remote) {
    if (localByEq.has(r.eqId) || pendingDeletes.has(r.eqId)) continue;
    put.push(fromRemote(r, null));
  }
  return { put, remove };
}
