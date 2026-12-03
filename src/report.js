// 설비 검사 결과 레포트 — 계산(모델), 그리기(캔버스), PDF 감싸기
// 계산은 calc.js 그대로(부식율·잔여수명·차기 검사일·판정). 값이 없는 항목은 숨긴다.
import * as C from './calc.js';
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
const fmt = (x, d = 2) => (x === null || x === undefined ? '-' : Number(x).toFixed(d));
const has = (v) => v !== null && v !== undefined && v !== '' && v !== '-';

/** 판정 중 가장 나쁜 것. 모두 미판정이면 '' */
export function worstJudge(list) {
  let best = '';
  for (const j of list) if ((RANK[j] ?? 0) > (RANK[best] ?? 0)) best = j;
  return best;
}

/**
 * 저장된 점검 한 건 → 레포트 모델.
 * - 이전 측정·부식율·잔여수명·다음 검사일은 입력 전 이력과 이번 값을 calc.js preview로 계산
 * - 판정은 저장할 때 정한 값을 그대로 쓴다
 */
export function buildInspectionModel({ item, eq, ptsOfEq = [], ptById, policy, inspByPt, today }) {
  const d = item.draft;
  const date = d.date;
  const newPts = d.newPts || [];
  const find = (pid) => ptById.get(pid) || newPts.find((p) => p.id === pid) || null;
  const rows = [];
  for (const [pid, v] of Object.entries(d.vals || {})) {
    const p = find(pid);
    if (!p) continue;
    const value = v.nt ? null : num(v.value);
    if (!v.nt && value === null) continue;
    const hist = inspByPt?.get(pid) || [];
    const before = hist.filter((r) => !r.notTaken && num(r.value) !== null && r.date < date);
    const prev = before.length ? before[before.length - 1] : null;
    let rate = null, rl = null, next = null;
    if (value !== null && eq) {
      const a = C.preview(p, eq, policy, hist, date, value, today);
      rate = a.rate;
      rl = a.rl;
      next = a.next;
    }
    const tmin = num(p.tmin);
    rows.push({
      no: v.no || p.no || pid,
      kind: p.kind || '',
      prev: prev ? { value: num(prev.value), date: prev.date } : null,
      value,
      nt: !!v.nt,
      rate,
      rl,
      tmin,
      margin: value !== null && tmin !== null ? value - tmin : null,
      judge: v.nt ? '' : (v.judge || ''),
      next,
      loc: p.loc || '',
    });
  }
  rows.sort((a, b) => String(a.no).localeCompare(String(b.no), 'ko', { numeric: true }));
  const measured = rows.filter((r) => r.value !== null);
  const ntCount = rows.filter((r) => r.nt).length;
  const total = ptsOfEq.length + newPts.length;
  const overall = worstJudge(measured.map((r) => r.judge));
  const minRow = measured.length ? measured.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  const prevDates = rows.map((r) => r.prev?.date).filter(Boolean);
  const nexts = rows.map((r) => r.next).filter(Boolean);
  const cycle = eq ? C.pCycle(ptsOfEq[0] || {}, eq, policy) : null;
  const visual = String(d.text || '').trim();
  const photosN = (d.photos || []).length;

  const info = [
    ['설비번호', eq?.tag || item.label],
    ['설비명', eq?.name],
    ['공장 · 공정', [eq?.plant, eq?.process].filter(Boolean).join(' · ')],
    ['설비 종류', eq?.type],
    ['등급', eq?.grade],
    ['재질', eq?.material],
    ['검사 방법', d.method],
    ['검사 주기', cycle !== null && cycle !== undefined ? `${cycle}개월` : null],
    ['이전 검사일', prevDates.length ? prevDates.sort().at(-1) : null],
    ['다음 검사 도래일', nexts.length ? nexts.sort()[0] : null],
  ].filter(([, v]) => has(v));

  const cards = [
    { label: '측정 포인트', value: `${measured.length}/${total}점`,
      sub: ntCount ? `측정 안 함 ${ntCount}점` : '', color: '#111' },
    { label: '최소 측정 두께', value: minRow ? `${fmt(minRow.value)} mm` : '-',
      sub: minRow ? `${minRow.no}${minRow.tmin !== null ? ` · 최소요구 ${fmt(minRow.tmin)}` : ''}` : '측정값 없음',
      color: '#111', hl: true },
    { label: '육안 점검', value: visual ? '기록 있음' : '-',
      sub: visual ? `${visual.length}자` : '입력 없음', color: '#111' },
    { label: '종합 판정', value: JUDGE_VIEW[overall].label,
      sub: measured.length ? `측정 ${measured.length}점 기준` : '판정할 값 없음', color: JUDGE_VIEW[overall].color },
  ];

  return {
    title: '설비 검사 결과',
    tag: eq?.tag || item.label || '',
    date,
    inspector: String(item.inspector || '').trim() || '미지정',
    issuedAt: item.issuedAt || '',
    info,
    cards,
    rows,
    overall,
    visual,
    photosN,
    criteria: [
      '판정 기준(앱 계산 규칙): 양호 = 합격 · 주의 = 잔여수명 2~5년(관찰) · 교체 검토 = 최소요구두께 이하 또는 잔여수명 2년 미만 · 미판정 = 최소요구두께 기준 데이터 없음',
      '부식율 = 이전 측정 대비 감소량 ÷ 경과 년수(단기·장기 중 큰 값) · 잔여수명 = (측정 − 최소요구두께) ÷ 부식율 · 다음 검사일 = 측정일 + (검사 주기와 잔여수명 × 0.5 중 짧은 기간)',
    ],
  };
}

const FONT = '"Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo","Noto Sans CJK KR","Noto Sans KR",sans-serif';
const W = 800; // 논리 너비(px). 실제 그림은 scale배로 그린다
const PAD = 16;
const INNER = W - PAD * 2;

function wrapText(ctx, text, maxW) {
  const s = String(text ?? '');
  if (ctx.measureText(s).width <= maxW) return s;
  let t = s;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

/** 긴 글을 줄 단위로 나눈다. maxLines를 넘으면 …로 끝낸다 */
function wrapLines(ctx, text, maxW, maxLines) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxW) {
        out.push(line);
        line = ch;
      } else line += ch;
    }
    out.push(line);
  }
  if (out.length > maxLines) {
    const keep = out.slice(0, maxLines);
    keep[maxLines - 1] = wrapText(ctx, keep[maxLines - 1] + '…', maxW);
    return keep;
  }
  return out;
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

const PHOTO_COLS = 3;
const PHOTO_GAP = 8;
const PHOTO_ASPECT = 4 / 3; // 칸 가로:세로 — 사진은 칸을 꽉 채우고 넘치는 부분만 잘라낸다
const DRAW_MAX_H = 600; // 도면이 세로로 너무 길면 이 높이까지만 쓴다

/**
 * 레포트 캔버스를 그린다. 아래로 차례로 쌓고, 끝난 높이만큼 잘라서 돌려준다.
 * @param image 도면 사진 ImageBitmap|null (없으면 섹션 생략)
 * @param photos 점검 사진 ImageBitmap[] (없으면 섹션 생략)
 */
export function drawReport(m, image, photos = [], scale = 2) {
  const big = document.createElement('canvas');
  big.width = W * scale;
  big.height = 4000 * scale;
  const ctx = big.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, 4000);

  // 상단 띠
  ctx.fillStyle = '#1f2430';
  ctx.fillRect(0, 0, W, 64);
  ctx.fillStyle = '#f5b301';
  ctx.beginPath(); ctx.arc(PAD + 6, 32, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 22px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(m.title, PAD + 22, 32);
  ctx.font = `400 13px ${FONT}`;
  ctx.fillStyle = '#cfd3dc';
  ctx.textAlign = 'right';
  ctx.fillText(`검사일 ${m.date}${m.inspector ? ` · 점검자 ${m.inspector}` : ''}`, W - PAD, 32);

  let y = 80;

  // 기본 정보 (값이 있는 항목만, 4열)
  const cw = INNER / 4;
  m.info.forEach(([label, value], i) => {
    const x = PAD + (i % 4) * cw;
    const yy = y + Math.floor(i / 4) * 52;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(label, x, yy + 14);
    ctx.fillStyle = '#111';
    ctx.font = `700 15px ${FONT}`;
    ctx.fillText(wrapText(ctx, value, cw - 16), x, yy + 36);
  });
  y += Math.ceil(m.info.length / 4) * 52 + 4;
  ctx.strokeStyle = '#e5e7eb';
  ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
  y += 12;

  // 도면 사진 (있을 때만): 가로를 꽉 채우고 사진 비율대로 높이를 정한다. 세로가 길면 DRAW_MAX_H까지만
  if (image) {
    const dh = Math.min(INNER * image.height / image.width, DRAW_MAX_H);
    const dw = Math.min(INNER, dh * image.width / image.height);
    ctx.drawImage(image, PAD + (INNER - dw) / 2, y, dw, dh);
    y += dh + 12;
  }

  // 요약 카드 4
  const gap = 12;
  const cardW = (INNER - gap * 3) / 4;
  const sh = 84;
  m.cards.forEach((c, i) => {
    const x = PAD + i * (cardW + gap);
    ctx.fillStyle = c.hl ? '#fff7e0' : '#f8f9fb';
    rrect(ctx, x, y, cardW, sh, 8); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 12px ${FONT}`;
    ctx.fillText(wrapText(ctx, c.label, cardW - 20), x + 12, y + 18);
    ctx.fillStyle = c.color;
    ctx.font = `700 21px ${FONT}`;
    ctx.fillText(wrapText(ctx, c.value, cardW - 20), x + 12, y + 46);
    ctx.fillStyle = '#6b7280';
    ctx.font = `400 11px ${FONT}`;
    ctx.fillText(wrapText(ctx, c.sub, cardW - 20), x + 12, y + 68);
  });
  y += sh + 14;

  // 포인트별 측정 결과 (값이 하나라도 있는 열만)
  if (m.rows.length) {
    ctx.fillStyle = '#1f2430';
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('두께 측정 결과', PAD, y + 8);
    y += 26;
    const any = (k) => m.rows.some((r) => r[k] !== null && r[k] !== undefined && r[k] !== '');
    const cols = [
      { h: '포인트', w: 1.5, f: (r) => r.no, align: 'left' },
      { h: '종류', w: 1.0, f: (r) => r.kind, show: true },
      { h: '이전 측정', w: 1.5, f: (r) => (r.prev ? `${fmt(r.prev.value)} (${r.prev.date})` : '-'), show: m.rows.some((r) => r.prev) },
      { h: '측정값', w: 1.0, f: (r) => (r.nt ? '미측정' : fmt(r.value)), bold: true, show: true },
      { h: '부식율(mm/년)', w: 1.2, f: (r) => (r.rate === null ? '-' : fmt(r.rate, 3)), show: any('rate') },
      { h: '잔여수명(년)', w: 1.2, f: (r) => (r.rl === null ? '-' : fmt(r.rl, 1)), show: any('rl') },
      { h: '최소요구', w: 1.0, f: (r) => (r.tmin === null ? '-' : fmt(r.tmin)), show: any('tmin') },
      { h: '여유', w: 1.0, f: (r) => (r.margin === null ? '-' : `${r.margin >= 0 ? '+' : ''}${fmt(r.margin)}`), show: any('margin') },
      { h: '판정', w: 1.2, judge: true, show: true },
      { h: '다음 검사', w: 1.3, f: (r) => r.next || '-', show: any('next') },
      { h: '메모', w: 1.3, f: (r) => r.loc || '', show: any('loc') },
    ].filter((c) => c.show);
    const totalW = cols.reduce((a, c) => a + c.w, 0);
    cols.forEach((c) => { c.px = (c.w / totalW) * INNER; });

    ctx.fillStyle = '#f1f2f5';
    ctx.fillRect(PAD, y, INNER, 30);
    ctx.fillStyle = '#374151';
    ctx.font = `700 11px ${FONT}`;
    ctx.textAlign = 'center';
    let cx = PAD;
    for (const c of cols) { ctx.fillText(c.h, cx + c.px / 2, y + 15); cx += c.px; }
    y += 30;
    for (const r of m.rows) {
      ctx.strokeStyle = '#e5e7eb';
      ctx.beginPath(); ctx.moveTo(PAD, y + 28); ctx.lineTo(PAD + INNER, y + 28); ctx.stroke();
      cx = PAD;
      for (const c of cols) {
        if (c.judge) {
          const jv = JUDGE_VIEW[r.judge];
          ctx.fillStyle = jv.color;
          ctx.beginPath(); ctx.arc(cx + 12, y + 14, 5, 0, Math.PI * 2); ctx.fill();
          ctx.textAlign = 'left';
          ctx.font = `700 12px ${FONT}`;
          ctx.fillText(jv.label, cx + 22, y + 14);
        } else {
          ctx.fillStyle = c.bold ? '#111' : '#374151';
          ctx.font = `${c.bold ? 700 : 400} 12px ${FONT}`;
          ctx.textAlign = c.align || 'center';
          const tx = c.align === 'left' ? cx + 8 : cx + c.px / 2;
          ctx.fillText(wrapText(ctx, c.f(r), c.px - 14), tx, y + 14);
        }
        cx += c.px;
      }
      y += 28;
    }
    y += 14;
  }

  // 육안 점검 결과 (입력이 있을 때만)
  if (m.visual) {
    ctx.fillStyle = '#1f2430';
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('육안 점검 결과', PAD, y + 8);
    y += 26;
    ctx.font = `400 13px ${FONT}`;
    const lines = wrapLines(ctx, m.visual, INNER - 24, 12);
    const boxH = 16 + lines.length * 20 + 12;
    ctx.fillStyle = '#f8f9fb';
    rrect(ctx, PAD, y, INNER, boxH, 8); ctx.fill();
    ctx.fillStyle = '#111';
    ctx.textAlign = 'left';
    lines.forEach((ln, i) => ctx.fillText(ln, PAD + 12, y + 16 + i * 20 + 10));
    y += boxH + 14;
  }

  // 점검 사진 (있을 때만, 격자). 칸은 4:3이고 사진으로 꽉 채운다(cover)
  if (photos.length) {
    ctx.fillStyle = '#1f2430';
    ctx.font = `700 14px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(`점검 사진 (${photos.length}장)`, PAD, y + 8);
    y += 24;
    const cellW = (INNER - PHOTO_GAP * (PHOTO_COLS - 1)) / PHOTO_COLS;
    const cellH = Math.round(cellW / PHOTO_ASPECT);
    photos.forEach((img, i) => {
      const x = PAD + (i % PHOTO_COLS) * (cellW + PHOTO_GAP);
      const yy = y + Math.floor(i / PHOTO_COLS) * (cellH + PHOTO_GAP);
      const k = Math.max(cellW / img.width, cellH / img.height);
      const sw = cellW / k, sh2 = cellH / k;
      ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh2) / 2, sw, sh2, x, yy, cellW, cellH);
    });
    y += Math.ceil(photos.length / PHOTO_COLS) * (cellH + PHOTO_GAP) + 4;
  }

  // 하단: 판정 기준, 발행 시각
  ctx.textAlign = 'left';
  ctx.fillStyle = '#6b7280';
  ctx.font = `400 11px ${FONT}`;
  for (const t of m.criteria) {
    for (const ln of wrapLines(ctx, t, INNER, 3)) { ctx.fillText(ln, PAD, y + 8); y += 16; }
  }
  y += 8;
  ctx.textAlign = 'right';
  ctx.fillText(`발행 ${m.issuedAt || ''} · ${APP}`, W - PAD, y + 8);
  y += 32;

  // 끝난 높이만큼 잘라서 돌려준다
  const out = document.createElement('canvas');
  out.width = W * scale;
  out.height = Math.ceil(y * scale);
  out.getContext('2d').drawImage(big, 0, 0);
  return out;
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
