// 사진·도면 압축: 1MB 이하 JPEG (명세 7장)
export const MAX_BYTES = 1048576;
const QUALITIES = [0.85, 0.75, 0.65, 0.55];

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('이미지를 읽을 수 없습니다'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

const toBlob = (canvas, q) => new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));

/** @param kind 'photo' | 'drawing' */
export async function compressImage(file, kind = 'photo') {
  const src = await decode(file);
  const w0 = src.width || src.naturalWidth;
  const h0 = src.height || src.naturalHeight;
  if (!w0 || !h0) throw new Error('이미지 크기를 알 수 없습니다');
  let long = Math.min(kind === 'drawing' ? 2600 : 2000, Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  try {
    for (let i = 0; i < 6; i++) {
      const s = long / Math.max(w0, h0);
      const w = Math.max(1, Math.round(w0 * s));
      const h = Math.max(1, Math.round(h0 * s));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(src, 0, 0, w, h);
      for (const q of QUALITIES) {
        const b = await toBlob(canvas, q);
        if (b && b.size <= MAX_BYTES) return b;
      }
      long = Math.round(long * 0.75);
    }
    throw new Error('1MB 이하로 줄이지 못했습니다');
  } finally {
    src.close?.();
    canvas.width = canvas.height = 0;
  }
}
