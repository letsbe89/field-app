// 시험용 기준 데이터(파일 ①) 생성. 결정적(seed 고정).
function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const TYPES = [
  ['열교환기', 'E', ['Shell', 'Channel', 'Head', 'Nozzle']],
  ['압력용기', 'V', ['Shell', 'Head', 'Nozzle', 'Boot']],
  ['반응기', 'R', ['Shell', 'Head', 'Nozzle', 'Skirt']],
  ['타워', 'T', ['Shell', 'Head', 'Nozzle', 'Skirt']],
  ['가열로', 'F', ['Radiant Tube', 'Convection Tube', 'Casing', 'Stack']],
  ['기타', 'TK', ['Shell', 'Head', 'Nozzle']],
];
const CODE = { Shell: 'S', Head: 'H', Nozzle: 'N', Channel: 'C', Boot: 'B', Skirt: 'K', 'Radiant Tube': 'RT', 'Convection Tube': 'CT', Casing: 'CS', Stack: 'ST' };
const PREFIX = ['T', 'P', 'U', 'B', 'C', 'A', 'D', 'E', 'W'];
const UNITS = ['TA1', 'PTA1', 'OSBL1', 'TA2', 'OSBL2', 'TA3', 'PTA3', 'OSBL3'];

const iso = (t) => new Date(t).toISOString().slice(0, 10);

export function makeSample(n = 1000, opts = {}) {
  const r = rng(42);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const eq = [], pts = [], insp = [];
  let pi = 0, ri = 0;
  for (let i = 1; i <= n; i++) {
    const [type, letter, kinds] = TYPES[i % TYPES.length];
    const useUnit = i % 3 !== 0;
    const num = 100 + i;
    const tag = useUnit ? `${500 + (i % 9)}-${letter}-${num}` : `${PREFIX[(i / 3) % PREFIX.length]}-${num}-${letter}`;
    const e = {
      id: 'e' + i, tag, name: `${type} ${num}호`, type, grade: pick(['A', 'B', 'C']),
      unit: useUnit ? UNITS[i % UNITS.length] : '', material: pick(['CS', 'SS304', 'SS316L', '1.25Cr']),
    };
    eq.push(e);
    const np = 1 + Math.floor(r() * 3);
    for (let k = 0; k < np; k++) {
      const kind = kinds[k % kinds.length];
      const nom = pick([6, 8, 10, 12, 14, 16]);
      const tmin = +(nom * (0.55 + r() * 0.15)).toFixed(1);
      const id = 'p' + ++pi;
      pts.push({
        id, eqId: e.id, no: `${tag.replace(/[\s-]/g, '')}-${CODE[kind]}-${String(k + 1).padStart(2, '0')}`, kind, nom, tmin,
        cycle: null, loc: pick(['상부', '하부', 'N1 주변', '용접부', '']), access: 'Ground', baseDate: '2024-01-01',
      });
      const nh = Math.floor(r() * 4);
      let v = nom - r() * 0.3;
      const rate = r() * 0.6;
      let t = Date.UTC(2014 + Math.floor(r() * 4), Math.floor(r() * 12), 1 + Math.floor(r() * 27));
      for (let h = 0; h < nh; h++) {
        insp.push({ id: 'r' + ++ri, pointId: id, date: iso(t), value: +v.toFixed(2), notTaken: false, judge: '', method: 'UT', source: '정기' });
        const yrs = 2 + r() * 3;
        t += yrs * 365.25 * 86400000;
        v -= rate * yrs;
        if (t > Date.UTC(2026, 9, 1)) break;
      }
    }
  }
  // 포탈이 하는 일: 공정·공장 계산, 미사용 공정(PTA2) 제외
  const LETTER = { T: 'TA1', P: 'PTA1', U: 'OSBL1', B: 'TA2', C: 'PTA2', A: 'OSBL2', D: 'TA3', E: 'PTA3', W: 'OSBL3' };
  const PLANT = { TA1: '1공장', PTA1: '1공장', OSBL1: '1공장', TA2: '2공장', PTA2: '2공장', OSBL2: '2공장', TA3: '3공장', PTA3: '3공장', OSBL3: '3공장' };
  const procOf = (e) => (PLANT[e.unit] ? e.unit : LETTER[e.tag[0]] || '');
  const keep = eq.filter((e) => procOf(e) !== 'PTA2');
  const ids = new Set(keep.map((e) => e.id));
  const kpts = pts.filter((p) => ids.has(p.eqId));
  const pids = new Set(kpts.map((p) => p.id));
  return {
    format: 'eims-field-base',
    version: 1,
    exportedAt: opts.exportedAt || '2026-12-02T09:00:00+09:00',
    dataVersion: 347,
    policy: {
      rlFactor: 0.5,
      cycle: {
        열교환기: { A: 36, B: 48, C: 72 }, 압력용기: { A: 36, B: 48, C: null }, 반응기: { A: 24, B: 36, C: 48 },
        타워: { A: 36, B: 48, C: 60 }, 가열로: { A: 24, B: 36, C: 48 },
      },
    },
    equipment: keep.map((e) => ({ id: e.id, tag: e.tag, name: e.name, type: e.type, grade: e.grade,
      plant: PLANT[procOf(e)] || '미분류', process: procOf(e), material: e.material })),
    points: kpts.map(({ id, eqId, no, kind, tmin, nom, cycle, loc, baseDate }) => ({ id, eqId, no, kind, tmin, nom, cycle, loc, baseDate })),
    history: insp.filter((h) => pids.has(h.pointId)).map(({ pointId, date, value, notTaken }) => ({ pointId, date, value, notTaken })),
  };
}
