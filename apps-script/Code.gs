/**
 * 현장 설비검사 앱 → 구글 드라이브 업로드 받기 (Google Apps Script 웹 앱)
 *
 * 설정: 아래 두 값을 바꾼 뒤 [배포] → [새 배포] → 유형 '웹 앱'
 *       실행 사용자: 나 / 액세스 권한: 모든 사용자
 * 앱이 보내는 것: POST (text/plain) {"code","name","data"(ZIP base64),"inspector","count"}
 */

// 1) ZIP을 모을 드라이브 폴더 ID — 폴더 주소 https://drive.google.com/drive/folders/여기부분
const FOLDER_ID = '여기에_폴더_ID';

// 2) 업로드 코드 — 현장 담당자에게만 알려 주는 암호. 비워 두면('') 누구나 올릴 수 있음
const UPLOAD_CODE = '여기에_업로드_코드';

const MAX_BYTES = 30 * 1024 * 1024; // ZIP 한 개 최대 30MB
const NAME_RE = /^eims-field_[0-9A-Za-z_-]{1,80}\.zip$/;

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (UPLOAD_CODE && req.code !== UPLOAD_CODE) return reply({ ok: false, error: '업로드 코드가 맞지 않습니다' });
    if (!NAME_RE.test(String(req.name || ''))) return reply({ ok: false, error: '파일 이름 형식이 맞지 않습니다' });
    const bytes = Utilities.base64Decode(String(req.data || ''));
    if (!bytes.length || bytes.length > MAX_BYTES) return reply({ ok: false, error: '파일 크기가 맞지 않습니다' });
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return reply({ ok: false, error: 'ZIP 파일이 아닙니다' });

    const folder = DriveApp.getFolderById(FOLDER_ID);
    const file = folder.createFile(Utilities.newBlob(bytes, 'application/zip', req.name));
    const who = String(req.inspector || '').slice(0, 50);
    file.setDescription(`현장 앱 업로드 · 설비 ${Number(req.count) || 0}기${who ? ' · 점검자 ' + who : ''}`);
    return reply({ ok: true, id: file.getId(), name: file.getName() });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

/** 브라우저로 주소를 열어 동작 확인용 */
function doGet() {
  return reply({ ok: true, app: 'eims-field-upload' });
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
