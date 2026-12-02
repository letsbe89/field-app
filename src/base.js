// 파일 ① 기준 데이터 (포탈 → 현장 앱) 읽기 — 요청서 3장
const str = (v) => (v === null || v === undefined ? '' : String(v));

export function parseBase(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('JSON 파일이 아닙니다');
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
      dataVersion: j.dataVersion ?? null,
      skipped: {
        eq: j.equipment.length - eq.length,
        pts: j.points.length - pts.length,
        history: (j.history?.length || 0) - insp.length,
      },
    },
  };
}
