// 내보낸 현장 입력 ZIP(파일 ②)을 요청서 4장 규칙으로 검사: node scripts/check-zip.mjs a.zip [기준데이터.json]
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ZIP 끝 레코드 없음');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const files = new Map();
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('중앙 디렉터리 손상');
    const flag = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (flag & 1) throw new Error(`${name}: 암호화됨`);
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const raw = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    if (method !== 0 && method !== 8) throw new Error(`${name}: 지원하지 않는 압축 방식 ${method}`);
    files.set(name, method === 8 ? inflateRawSync(raw) : raw);
    p += 46 + nl + xl + cl;
  }
  return files;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/;
const KINDS = ['Shell', 'Head', 'Nozzle', 'Channel', 'Boot', 'Skirt', 'Radiant Tube', 'Convection Tube', 'Casing', 'Stack', 'Burner', '기타'];
const METHODS = ['UT', 'CR', 'RT', 'PAUT', 'VT', 'MT', 'PT', 'ECT'];

/** @returns 문제 목록(빈 배열이면 통과) */
export function checkZip(buf, base = null, today = null) {
  const errs = [];
  const err = (m) => errs.push(m);
  const files = readZip(buf);
  for (const name of files.keys()) if (!/^[A-Za-z0-9._\/-]+$/.test(name)) err(`ZIP 안 파일명에 허용되지 않는 글자: ${name}`);
  const mf = files.get('manifest.json');
  if (!mf) return [...errs, 'manifest.json 없음'];
  let m;
  try { m = JSON.parse(mf.toString('utf8')); } catch { return [...errs, 'manifest.json JSON 오류']; }
  if (m.format !== 'eims-field-input' || m.version !== 1) err('format/version 불일치');
  if (!ISO.test(m.createdAt || '')) err('createdAt 형식');
  if (m.baseDataVersion === undefined || m.baseExportedAt === undefined) err('baseDataVersion/baseExportedAt 없음');
  if (m.inspector !== undefined && (typeof m.inspector !== 'string' || m.inspector.length > 50)) err('inspector 50자 초과');
  if (!Array.isArray(m.batches) || !m.batches.length) err('batches 비어 있음');
  const used = new Set(['manifest.json']);
  const ids = new Set();
  const nos = new Set((base?.points || []).map((p) => p.no.toLowerCase()));
  const basePts = new Map((base?.points || []).map((p) => [p.id, p]));
  const baseEq = new Map((base?.equipment || []).map((e) => [e.id, e]));
  const useFile = (f, where) => {
    const b = files.get(f);
    if (!b) return err(`${where}: 없는 파일 ${f}`);
    used.add(f);
    if (b.length > 1048576) err(`${f}: 1MB 초과 (${b.length})`);
    if (!(b[0] === 0xff && b[1] === 0xd8)) err(`${f}: JPEG 아님`);
  };
  const uid = (id, where) => {
    if (!ID.test(id || '')) err(`${where}: id 형식 ${id}`);
    if (ids.has(id)) err(`${where}: 중복 id ${id}`);
    ids.add(id);
  };
  for (const b of m.batches || []) {
    const w = b.eqTag || b.eqId;
    if (!b.eqId || !b.eqTag) err(`${w}: eqId/eqTag 없음`);
    if (base && baseEq.get(b.eqId)?.tag !== b.eqTag) err(`${w}: 기준 데이터와 eqId·eqTag 불일치`);
    const d = b.drawings || [], p = b.points || [], r = b.records || [], v = b.visits || [];
    if (!d.length && !p.length && !r.length && !v.length) err(`${w}: 빈 batch`);
    if (d.length > 20 || p.length > 100 || r.length > 500 || v.length > 50) err(`${w}: 개수 한도 초과`);
    for (const x of d) {
      uid(x.id, `${w} 도면`);
      if (!x.name || x.name.length > 200) err(`${w} 도면 name`);
      if (!['도면', 'P&ID', 'ISO', '사진', '기타'].includes(x.kind)) err(`${w} 도면 kind`);
      if (!/^drawings\/.+\.jpg$/.test(x.file || '')) err(`${w} 도면 file 경로`);
      useFile(x.file, `${w} 도면`);
    }
    const newIds = new Set();
    for (const x of p) {
      uid(x.id, `${w} 포인트`);
      newIds.add(x.id);
      if (!x.no || x.no.length > 60) err(`${w} 포인트 no`);
      else if (nos.has(x.no.toLowerCase())) err(`${w}: 이미 있는 포인트번호 ${x.no}`);
      else nos.add(x.no.toLowerCase());
      if (!KINDS.includes(x.kind)) err(`${w} 포인트 kind ${x.kind}`);
      for (const k of ['nom', 'tmin']) if (x[k] !== null && !(typeof x[k] === 'number' && x[k] >= 0 && x[k] <= 1000)) err(`${w} 포인트 ${k}`);
      if ((x.loc || '').length > 200) err(`${w} 포인트 loc`);
    }
    for (const x of r) {
      uid(x.id, `${w} 측정`);
      if (!newIds.has(x.pointId)) {
        if (base) {
          const bp = basePts.get(x.pointId);
          if (!bp) err(`${w}: 없는 포인트 ${x.pointId}`);
          else if (bp.eqId !== b.eqId) err(`${w}: 다른 설비의 포인트 ${x.pointId}`);
          else if (bp.no !== x.pointNo) err(`${w}: pointNo 불일치 ${x.pointNo}`);
        }
      } else if (p.find((q) => q.id === x.pointId).no !== x.pointNo) err(`${w}: 새 포인트 pointNo 불일치`);
      if (!DATE.test(x.date || '') || (today && x.date > today)) err(`${w} 측정 date ${x.date}`);
      if (x.notTaken ? x.value !== null : !(typeof x.value === 'number' && x.value >= 0 && x.value <= 10000)) err(`${w} 측정 value`);
      if (!METHODS.includes(x.method)) err(`${w} 측정 method`);
      if (!['합격', '관찰', '불합격', ''].includes(x.judge) || (x.notTaken && x.judge !== '')) err(`${w} 측정 judge`);
    }
    for (const x of v) {
      uid(x.id, `${w} 육안점검`);
      if (!DATE.test(x.date || '')) err(`${w} 육안점검 date`);
      if ((x.text || '').length > 10000) err(`${w} 육안점검 text 길이`);
      if (!x.text && !(x.photos || []).length) err(`${w}: 빈 육안점검`);
      if ((x.photos || []).length > 30) err(`${w}: 사진 30장 초과`);
      for (const f of x.photos || []) {
        if (!/^photos\/.+\.jpg$/.test(f)) err(`${w} 사진 경로 ${f}`);
        useFile(f, `${w} 사진`);
      }
    }
  }
  for (const name of files.keys()) if (!used.has(name)) err(`manifest가 가리키지 않는 파일: ${name}`);
  return errs;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [zip, basePath] = process.argv.slice(2);
  if (!zip) { console.error('사용법: node scripts/check-zip.mjs a.zip [기준데이터.json]'); process.exit(2); }
  const buf = readFileSync(zip);
  const m = JSON.parse(readZip(buf).get('manifest.json')?.toString('utf8') || '{}');
  const errs = checkZip(buf, basePath ? JSON.parse(readFileSync(basePath, 'utf8')) : null);
  console.log(`${zip}: ${(buf.length / 1048576).toFixed(2)}MB · 설비 ${m.batches?.length ?? 0}기`);
  for (const b of m.batches || []) {
    console.log(`  ${b.eqTag}: 도면 ${b.drawings.length} · 새 포인트 ${b.points.length} · 측정 ${b.records.length} · 육안점검 ${b.visits.length} · 사진 ${b.visits.reduce((s, v) => s + v.photos.length, 0)}`);
  }
  console.log(errs.length ? '문제:\n  ' + errs.join('\n  ') : '통과');
  process.exit(errs.length ? 1 : 0);
}
