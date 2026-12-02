// 구글 드라이브 업로드 (Apps Script 웹 앱으로 POST). apps-script/Code.gs 참고
// Apps Script는 CORS 사전 요청(OPTIONS)을 받지 않으므로 text/plain '단순 요청'으로 보낸다.

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error || new Error('파일을 읽지 못했습니다'));
    r.readAsDataURL(blob);
  });
}

// 허용: Apps Script 웹 앱 주소 또는 Supabase Edge Function 주소
export const isUploadUrl = (u) => {
  const s = String(u || '');
  return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(s)
    || /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/upload$/.test(s);
};

/** @returns {Promise<{id, name}>} 실패하면 Error(message, {offline}) */
export async function uploadZip(url, { code, name, blob, inspector, count }, fetchImpl = fetch) {
  const data = await blobToBase64(blob);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ code, name, data, inspector, count }),
      redirect: 'follow',
    });
  } catch {
    const e = new Error(navigator.onLine ? '업로드 서버에 연결하지 못했습니다' : '오프라인입니다');
    e.offline = true;
    throw e;
  }
  let j = null;
  try { j = await res.json(); } catch { /* 아래에서 처리 */ }
  if (!res.ok || !j) throw new Error(`업로드 실패 (${res.status})`);
  if (!j.ok) throw new Error(j.error || '업로드 실패');
  return j;
}
