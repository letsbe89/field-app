// 배관 두께 측정 결과 레포트 — 계산(모델), 그리기(캔버스), PDF 감싸기
// 판정은 저장할 때 calc.js로 정한 값(합격·관찰·불합격)을 그대로 쓴다.
import { APP } from './config.js';

export const JUDGE_VIEW = {
  합격: { label: '양호', color: '#1a9e5c' },
  관찰: { label: '주의', color: '#e8890c' },
  불합격: { label: '교체 검토', color: '#d93a3a' },
  '': { label: '미판정', color: '#8a8f98' },
};
const RANK = { 불합격: 3, 관찰: 2, 합격: 1, '': 0 };
const num = (x) => {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) ? n : null;
};
const fmt = (x, d = 2) => (x === null || x === undefined ? '-' : x.toFixed(d));

/** 판정 중 가장 나쁜 것. 모두 미판정이면 '' */
export function worstJudge(list) {
  let best = '';
  for (const j of list) if ((RANK[j] ?? 0) > (RANK[best] ?? 0)) best = j;
  return best;
}

/**
 * 저장된 입력 한 건 → 레포트 모델. 화면·그림에 쓰는 값만 담는다.
 * 기준 데이터에 없는 값(라인번호·구경·스케줄, 대부분의 최소요구두께)은 null/'-'로 둔다.
 */
export function buildReportModel({ item, eq, ptsOfEq = [], ptById }) {
  const d = item.draft;
  const newPts = d.newPts || [];
  const find = (pid) => ptById.get(pid) || newPts.find((p) => p.id === pid) || null;
  const rows = [];
  for (const [pid, v] of Object.entries(d.vals || {})) {
    const p = find(pid);
    const value = v.nt ? null : num(v.value);
    if (!v.nt && value === null) continue;
    const nom = num(p?.nom);
    const tmin = num(p?.tmin);
    rows.push({
      no: v.no || p?.no || pid,
      loc: p?.loc || '',
      value,
      nt: !!v.nt,
      nom,
      tmin,
      rate: value !== null && nom ? ((nom - value) / nom) * 100 : null,
      margin: value !== null && tmin !== null ? value - tmin : null,
      judge: v.nt ? '' : (v.judge || ''),
    });
  }
  rows.sort((a, b) => String(a.no).localeCompare(String(b.no), 'ko', { numeric: true }));
  const measured = rows.filter((r) => r.value !== null);
  const pick = (arr) => arr.find((x) => x !== null) ?? null;
  const rates = measured.map((r) => r.rate).filter((x) => x !== null);
  const margins = measured.map((r) => r.margin).filter((x) => x !== null);
  const minRow = measured.length ? measured.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  const overall = worstJudge(measured.map((r) => r.judge));
  const nom = pick(rows.map((r) => r.nom));
  const tmin = pick(rows.map((r) => r.tmin));
  return {
    title: '배관 두께 측정 결과',
    tag: eq?.tag || item.label || '',
    date: d.date,
    inspector: item.inspector || '',
    issuedAt: item.issuedAt || '',
    header: {
      lineNo: '-',
      location: [eq?.name, eq?.plant, eq?.process].filter(Boolean).join(' · ') || '-',
      sizeSch: '-',
      material: eq?.material || '-',
      nom,
      tmin,
      points: `${measured.length}/${ptsOfEq.length + newPts.length}점`,
      overall,
    },
    summary: {
      minValue: minRow ? minRow.value : null,
      minTmin: minRow ? minRow.tmin : tmin,
      maxRate: rates.length ? Math.max(...rates) : null,
      nomUsed: nom,
      margin: margins.length ? Math.min(...margins) : null,
      overall,
      measuredCount: measured.length,
    },
    rows,
  };
}

const FONT = '"Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo","Noto Sans CJK KR","Noto Sans KR",sans-serif';
const W = 800; // 논리 너비(px). 실제 그림은 2배로 그린다

function wrapText(ctx, text, maxW) {
  const s = String(text ?? '');
  if (ctx.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 레포트 모델과 도면 사진(ImageBitmap 또는 null)으로 캔버스를 그린다 */
const PHOTO_COLS = 3;
const PHOTO_CELL_H = 170;
const PHOTO_GAP = 12;

/** 점검 사진 섹션 높이(사진이 없으면 0) */
function photoSectionH(n) {
  return n ? 40 + Math.ceil(n / PHOTO_COLS) * (PHOTO_CELL_H + PHOTO_GAP) : 0;
}

/**
 * 레포트 캔버스를 그린다.
 * @param image 도면 사진 ImageBitmap|null (마커 없이 그대로 보여 줌)
 * @param photos 점검 사진 ImageBitmap[] (레포트 맨 아래 격자로 배치)
 */
export function drawReport(m, image, photos = [], scale = 2) {
  const pad = 24;
  const inner = W - pad * 2;
  const rowsH = Math.max(1, m.rows.length) * 28;
  const tableEnd = 662 + rowsH;
  const fy = tableEnd + 22; // 판정 기준 문구 시작 y
  const H = fy + 40 + photoSectionH(photos.length) + 40;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 상단 띠
  ctx.fillStyle = '#1f2430';
  ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = '#f5b301';
  ctx.beginPath(); ctx.arc(pad + 6, 32, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 22px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(m.title, pad + 22, 32);
  ctx.font = `400 13px ${FONT}`;
  ctx.fillStyle = '#cfd3dc';
  ctx.textAlign = 'right';
  ctx.fillText(`측정일 ${m.date} · 측정자 ${m.inspector || '-'}`, W - pad, 32);

  // 기본 정보 4×2
  const h = m.header;
  const jv = JUDGE_VIEW[h.overall];
  const cells = [
    ['라인번호', h.lineNo, '#111'], ['설비 · 위치', `${m.tag}${h.location !== '-' ? ' · ' + h.location : ''}`, '#111'],
    ['구경 · 스케줄', h.sizeSch, '#111'], ['재질', h.material, '#111'],
    ['공칭두께', h.nom === null ? '-' : `${fmt(h.nom)} mm`, '#111'],
    ['최소요구두께', h.tmin === null ? '-' : `${fmt(h.tmin)} mm`, '#111'],
    ['측정포인트', h.points, '#111'], ['종합 판정', jv.label, jv.color],
  ];
  const cw = inner / 4;
  cells.forEach(([label, value, color], i) => {
    const x = pad + (i % 4) * cw;
    const y = 80 + Math.floor(i / 4) * 58;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(label, x, y + 16);
    ctx.fillStyle = color;
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText(wrapText(ctx, value, cw - 16), x, y + 40);
  });
  ctx.strokeStyle = '#e5e7eb';
  ctx.beginPath(); ctx.moveTo(pad, 196); ctx.lineTo(W - pad, 196); ctx.stroke();

  // 도면 사진 (마커 없이 원본 그대로)
  const iy = 212, ih = 300, ix = pad, iw = inner;
  ctx.fillStyle = '#55566a';
  ctx.fillRect(ix, iy, iw, ih);
  if (image) {
    const s = Math.min(iw / image.width, ih / image.height);
    const dw = image.width * s, dh = image.height * s;
    ctx.drawImage(image, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#d1d5db';
    ctx.font = `400 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('도면 사진 없음', ix + iw / 2, iy + ih / 2);
  }
  // 요약 카드 4
  const sy = 528, sh = 84, gap = 12, cardW = (inner - gap * 3) / 4;
  const sm = m.summary;
  const sub = (t) => t;
  const cards = [
    { label: '최소 측정 두께', value: sm.minValue === null ? '-' : `${fmt(sm.minValue)} mm`,
      sub: sm.minTmin === null ? '최소요구두께 없음' : `최소요구 ${fmt(sm.minTmin)} mm`, color: '#111', hl: true },
    { label: '최대 감육률', value: sm.maxRate === null ? '-' : `${sm.maxRate.toFixed(1)}%`,
      sub: sm.nomUsed === null ? '공칭두께 없음' : `공칭 ${fmt(sm.nomUsed)} mm 기준`, color: '#111' },
    { label: '여유 (t − t최소)', value: sm.margin === null ? '-' : `${sm.margin >= 0 ? '+' : ''}${fmt(sm.margin)} mm`,
      sub: sm.margin === null ? '최소요구두께 없음' : '가장 얇은 포인트 기준', color: sm.margin !== null && sm.margin < 0 ? '#d93a3a' : '#111' },
    { label: '종합 판정', value: JUDGE_VIEW[sm.overall].label, sub: `측정 ${sm.measuredCount}점`, color: JUDGE_VIEW[sm.overall].color },
  ];
  cards.forEach((c, i) => {
    const x = pad + i * (cardW + gap);
    ctx.fillStyle = c.hl ? '#fff7e0' : '#f8f9fb';
    rrect(ctx, x, sy, cardW, sh, 8); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(wrapText(ctx, c.label, cardW - 20), x + 12, sy + 18);
    ctx.fillStyle = c.color;
    ctx.font = `700 22px ${FONT}`;
    ctx.fillText(wrapText(ctx, c.value, cardW - 20), x + 12, sy + 46);
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 11px ${FONT}`;
    ctx.fillText(wrapText(ctx, sub(c.sub), cardW - 20), x + 12, sy + 68);
  });

  // 포인트별 표
  const ty = 632;
  const cols = [['#', 40], ['방향', 70], ['측정두께(mm)', 110], ['감육률', 90], ['여유(mm)', 100], ['판정', 120], ['메모', inner - 530]];
  ctx.fillStyle = '#f1f2f5';
  ctx.fillRect(pad, ty, inner, 30);
  ctx.fillStyle = '#374151';
  ctx.font = `700 12px ${FONT}`;
  let cx0 = pad;
  for (const [label, w] of cols) {
    ctx.textAlign = 'center';
    ctx.fillText(label, cx0 + w / 2, ty + 15);
    cx0 += w;
  }
  let ry = ty + 30;
  if (!m.rows.length) {
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('측정값이 없습니다', W / 2, ry + 14);
    ry += 28;
  }
  m.rows.forEach((r, i) => {
    ctx.strokeStyle = '#e5e7eb';
    ctx.beginPath(); ctx.moveTo(pad, ry + 28); ctx.lineTo(pad + inner, ry + 28); ctx.stroke();
    const jvr = JUDGE_VIEW[r.judge];
    const vals = [
      String(i + 1), '-',
      r.nt ? '미측정' : fmt(r.value),
      r.rate === null ? '-' : `${r.rate.toFixed(1)}%`,
      r.margin === null ? '-' : `${r.margin >= 0 ? '+' : ''}${fmt(r.margin)}`,
      null,
      [r.no, r.loc].filter(Boolean).join(' · '),
    ];
    cx0 = pad;
    cols.forEach(([, w], c) => {
      if (c === 5) {
        ctx.fillStyle = jvr.color;
        ctx.beginPath(); ctx.arc(cx0 + 18, ry + 14, 5, 0, Math.PI * 2); ctx.fill();
        ctx.textAlign = 'left';
        ctx.font = `700 13px ${FONT}`;
        ctx.fillText(jvr.label, cx0 + 30, ry + 14);
      } else if (c === 6) {
        ctx.fillStyle = '#374151';
        ctx.font = `400 12px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.fillText(wrapText(ctx, vals[c], w - 12), cx0 + 6, ry + 14);
      } else {
        ctx.fillStyle = c === 2 ? '#111' : '#374151';
        ctx.font = `${c === 2 ? 700 : 400} 13px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(vals[c], cx0 + w / 2, ry + 14);
      }
      cx0 += w;
    });
    ry += 28;
  });

  // 하단: 판정 기준, 점검 사진, 발행 시각
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = `400 11px ${FONT}`;
  const notes = [
    '판정 기준(앱 계산 규칙): 양호 = 합격 · 주의 = 잔여수명 2~5년(관찰) · 교체 검토 = 최소요구두께 이하 또는 잔여수명 2년 미만',
    '감육률 = (공칭두께 − 측정두께) ÷ 공칭두께 × 100 · 여유 = 측정두께 − 최소요구두께 · 기준 데이터에 값이 없으면 판정하지 않고 "미판정"',
  ];
  notes.forEach((t, i) => ctx.fillText(wrapText(ctx, t, inner), pad, fy + i * 16));

  let end = fy + 40;
  if (photos.length) {
    const sy = fy + 40;
    ctx.fillStyle = '#1f2430';
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(`점검 사진 (${photos.length}장)`, pad, sy + 10);
    const cellW = (inner - PHOTO_GAP * (PHOTO_COLS - 1)) / PHOTO_COLS;
    photos.forEach((img, i) => {
      const x = pad + (i % PHOTO_COLS) * (cellW + PHOTO_GAP);
      const y = sy + 28 + Math.floor(i / PHOTO_COLS) * (PHOTO_CELL_H + PHOTO_GAP);
      ctx.fillStyle = '#f1f2f5';
      ctx.fillRect(x, y, cellW, PHOTO_CELL_H);
      const k = Math.min(cellW / img.width, PHOTO_CELL_H / img.height);
      const dw = img.width * k, dh = img.height * k;
      ctx.drawImage(img, x + (cellW - dw) / 2, y + (PHOTO_CELL_H - dh) / 2, dw, dh);
    });
    end = sy + photoSectionH(photos.length);
  }

  ctx.fillStyle = '#6b7280';
  ctx.font = `400 11px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`발행 ${m.issuedAt || ''} · ${APP}`, W - pad, end + 6);
  return canvas;
}

/** JPEG 한 장을 담은 한 쪽짜리 PDF (A4 가로 너비에 맞춤) */
export function makePdf(jpeg, imgW, imgH) {
  const pageW = 595.28;
  const pageH = +(pageW * imgH / imgW).toFixed(2);
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let len = 0;
  const push = (x) => {
    const b = typeof x === 'string' ? enc.encode(x) : x;
    parts.push(b);
    len += b.length;
  };
  const obj = (n, body) => {
    offsets[n] = len;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = len;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  let x = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  x += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  push(x);
  const out = new Uint8Array(len);
  let p = 0;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}
