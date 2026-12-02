// 시험용 기준 데이터 파일 ① 만들기: node scripts/make-sample.mjs [출력경로]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { makeSample } from './sample-data.js';

const out = process.argv[2] || 'samples/eims-field-base_sample.json';
const exportedAt = process.argv[3];
mkdirSync(dirname(out), { recursive: true });
const d = makeSample(1000, exportedAt ? { exportedAt } : {});
writeFileSync(out, JSON.stringify(d));
console.log(`${out}: 설비 ${d.equipment.length} · 포인트 ${d.points.length} · 이력 ${d.history.length}`);
