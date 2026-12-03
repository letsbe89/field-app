// 파일 ② 현장 입력 ZIP 만들기 — 요청서 4장, 2-4
import { makeZip } from './zip.js';
import { isoLocal } from './calc.js';

export const ZIP_LIMIT = 25 * 1000 * 1000; // 25MB (메일 첨부 한도 고려)
export const UPLOAD_LIMIT = 15 * 1000 * 1000; // 드라이브 업로드는 한 번에 15MB까지(base64로 약 20MB)
const pad2 = (n) => String(n).padStart(2, '0');

/** 저장된 설비 입력 하나 → manifest batch + ZIP에 넣을 파일 */
export function itemToBatch(item) {
  const d = item.draft;
  const files = [];
  const nDw = d.drawings.length;
  const drawings = d.drawings.map((x, i) => {
    const file = `drawings/${x.id}.jpg`;
    files.push({ name: file, data: x.blob });
    return { id: x.id, name: `현장 촬영 도면 ${d.date}${nDw > 1 ? ` (${i + 1})` : ''}`, kind: '도면', file };
  });
  const points = d.newPts.map(({ id, no, kind, nom, tmin, loc }) => ({ id, no, kind, nom, tmin, loc: loc || '' }));
  const records = Object.entries(d.vals).map(([pid, v]) => ({
    id: d.ids['r' + pid], pointId: pid, pointNo: v.no, date: d.date,
    value: v.nt ? null : Number(v.value), notTaken: !!v.nt, method: d.method, judge: v.nt ? '' : (v.judge || ''),
  }));
  const visits = [];
  if (d.text || d.photos.length) {
    const vid = d.ids.visit;
    visits.push({
      id: vid, date: d.date, text: d.text,
      photos: d.photos.map((p, i) => {
        const file = `photos/${vid}-${pad2(i + 1)}.jpg`;
        files.push({ name: file, data: p.blob });
        return file;
      }),
    });
  }
  const batch = { eqId: item.eqId, eqTag: item.label, inspector: String(item.inspector || '').trim(), drawings, points, records, visits };
  const size = files.reduce((s, f) => s + (f.data.size ?? f.data.length) + 100 + f.name.length * 2, 0)
    + new TextEncoder().encode(JSON.stringify(batch)).length + 200;
  return { batch, files, size };
}

function stampName(d) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/**
 * 설비 입력들 → ZIP 파일들. 기준 데이터 버전이 다르면 다른 ZIP(manifest에 기준이 하나뿐이라서),
 * 25MB를 넘으면 설비 단위로 나눈다(한 설비는 한 파일).
 * @returns [{name, blob, itemIds, eqCount, oversize}]
 */
export async function buildExports(items, { inspector = '', app = '', now = new Date(), limit = ZIP_LIMIT } = {}) {
  const groups = new Map();
  for (const it of items) {
    const key = `${it.base?.dataVersion ?? ''}|${it.base?.exportedAt ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const buckets = [];
  for (const list of groups.values()) {
    let cur = null;
    for (const it of list) {
      const b = itemToBatch(it);
      if (!cur || (cur.list.length && cur.size + b.size > limit)) {
        cur = { base: it.base || {}, list: [], size: 2000 };
        buckets.push(cur);
      }
      cur.list.push({ it, ...b });
      cur.size += b.size;
    }
  }
  const createdAt = isoLocal(now);
  const out = [];
  for (const [k, bk] of buckets.entries()) {
    const manifest = {
      format: 'eims-field-input',
      version: 1,
      createdAt,
      app,
      baseDataVersion: bk.base.dataVersion ?? null,
      baseExportedAt: bk.base.exportedAt ?? '',
      ...(inspector.trim() ? { inspector: inspector.trim().slice(0, 50) } : {}),
      batches: bk.list.map((x) => x.batch),
    };
    const entries = [{ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) }, ...bk.list.flatMap((x) => x.files)];
    const blob = await makeZip(entries, now);
    const n = bk.list.length;
    const part = buckets.length > 1 ? `_${k + 1}of${buckets.length}` : '';
    out.push({
      name: `eims-field_${stampName(now)}_${n}eq${part}.zip`,
      blob, itemIds: bk.list.map((x) => x.it.id), eqCount: n, oversize: blob.size > limit,
    });
  }
  return out;
}
