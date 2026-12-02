// 파일 ① 기준 데이터 (포탈 → 현장 앱) 읽기 — 요청서 3장
// 임시: 포탈 전체 문서(api/inspection-portal/state 응답)도 받아서 기준 데이터 형식으로 바꿔 읽는다.
const str = (v) => (v === null || v === undefined ? '' : String(v));

// 공장·공정 (첫 명세 6-5). 기준 데이터 파일에서는 포탈이 계산해 넣지만, 포탈 문서에는 없어서 여기서 계산
const LETTER_PROC = { T: 'TA1', P: 'PTA1', U: 'OSBL1', B: 'TA2', C: 'PTA2', A: 'OSBL2', D: 'TA3', E: 'PTA3', W: 'OSBL3' };
const PROC_PLANT = { TA1: '1공장', PTA1: '1공장', OSBL1: '1공장', TA2: '2공장', PTA2: '2공장', OSBL2: '2공장', TA3: '3공장', PTA3: '3공장', OSBL3: '3공장' };
const HIDE_PROCS = new Set(['PTA2']); // 미사용 공정 (포탈 HIDE_PROCS와 같음)

function procOf(e) {
  if (e?.unit && PROC_PLANT[e.unit]) return e.unit;
  return LETTER_PROC[str(e?.tag).trim().charAt(0).toUpperCase()] || '';
}

function isPortalState(j) {
  const d = j?.data && typeof j.data === 'object' ? j.data : j;
  return Array.isArray(d?.eq) && Array.isArray(d?.pts);
}

/** 포탈 전체 문서 → 기준 데이터 v1 형식 */
export function stateToBase(j, now = new Date()) {
  const d = j?.data && typeof j.data === 'object' ? j.data : j;
  const p2 = (n) => String(n).padStart(2, '0');
  const off = -now.getTimezoneOffset();
  const exportedAt = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}T${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}${off >= 0 ? '+' : '-'}${p2(Math.floor(Math.abs(off) / 60))}:${p2(Math.abs(off) % 60)}`;
  const equipment = d.eq
    .filter((e) => e && !HIDE_PROCS.has(procOf(e)))
    .map((e) => ({
      id: e.id, tag: e.tag, name: e.name, type: e.type, grade: e.grade,
      plant: PROC_PLANT[procOf(e)] || '미분류', process: procOf(e), material: e.material,
    }));
  const ids = new Set(equipment.map((e) => str(e.id)));
  const points = d.pts.filter((p) => p && ids.has(str(p.eqId)));
  const pids = new Set(points.map((p) => str(p.id)));
  return {
    format: 'eims-field-base',
    version: 1,
    exportedAt,
    dataVersion: j?.version ?? null,
    policy: d.policy || {},
    equipment,
    points: points.map(({ id, eqId, no, kind, tmin, nom, cycle, loc, baseDate }) => ({ id, eqId, no, kind, tmin, nom, cycle, loc, baseDate })),
    history: (d.insp || [])
      .filter((r) => r && pids.has(str(r.pointId)))
      .map(({ pointId, date, value, notTaken }) => ({ pointId, date, value: notTaken ? null : value, notTaken: !!notTaken })),
  };
}

export function parseBase(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('JSON 파일이 아닙니다');
  }
  let fromPortal = false;
  if (j?.format !== 'eims-field-base' && isPortalState(j)) {
    j = stateToBase(j);
    fromPortal = true;
  }
  if (j?.format !== 'eims-field-base' || j.version !== 1) {
    throw new Error('지원하지 않는 파일입니다 (기준 데이터 eims-field-base v1이 아님)');
  }
  if (!Array.isArray(j.equipment) || !Array.isArray(j.points)) throw new Error('설비·측정포인트 목록이 없습니다');

  const eq = j.equipment
    .filter((e) => e && e.id && e.tag)
    .map((e) => ({
      id: str(e.id), tag: str(e.tag), name: str(e.name), type: str(e.type), grade: str(e.grade),
      plant: str(e.plant) || '미분류', process: str(e.process), material: str(e.material),
    }));
  const eqIds = new Set(eq.map((e) => e.id));
  const pts = j.points
    .filter((p) => p && p.id && p.no && eqIds.has(str(p.eqId)))
    .map((p) => ({
      id: str(p.id), eqId: str(p.eqId), no: str(p.no), kind: str(p.kind),
      tmin: p.tmin ?? null, nom: p.nom ?? null, cycle: p.cycle ?? null, loc: str(p.loc), baseDate: p.baseDate || null,
    }));
  const ptIds = new Set(pts.map((p) => p.id));
  const insp = (Array.isArray(j.history) ? j.history : [])
    .filter((h) => h && ptIds.has(str(h.pointId)))
    .map((h) => ({ pointId: str(h.pointId), date: str(h.date), value: h.value ?? null, notTaken: !!h.notTaken }));

  return {
    D: { policy: j.policy && typeof j.policy === 'object' ? j.policy : {}, eq, pts, insp },
    meta: {
      exportedAt: str(j.exportedAt),
      fromPortal,
      dataVersion: j.dataVersion ?? null,
      skipped: {
        eq: j.equipment.length - eq.length,
        pts: j.points.length - pts.length,
        history: (j.history?.length || 0) - insp.length,
      },
    },
  };
}
