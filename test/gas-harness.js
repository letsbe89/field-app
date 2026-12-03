// apps-script/Code.gs를 Node에서 돌리기 위한 가짜 구글 환경(DriveApp·Utilities·ContentService)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export function loadGas({ folderId = 'FOLDER1', code = 'secret' } = {}) {
  const saved = [];
  const src = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8')
    .replace("'여기에_폴더_ID'", JSON.stringify(folderId))
    .replace("'여기에_업로드_코드'", JSON.stringify(code));
  const ctx = {
    Utilities: {
      base64Decode: (s) => [...Buffer.from(s, 'base64')].map((b) => (b > 127 ? b - 256 : b)), // GAS는 부호 있는 바이트
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
    },
    DriveApp: {
      getFolderById: (id) => {
        if (id !== folderId) throw new Error('폴더 없음');
        return {
          createFile: (blob) => {
            const f = { id: 'F' + (saved.length + 1), name: blob.name, size: blob.bytes.length, desc: '' };
            saved.push(f);
            return { getId: () => f.id, getName: () => f.name, setDescription: (d) => { f.desc = d; } };
          },
        };
      },
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
  return { post, get: () => JSON.parse(ctx.doGet().text), saved };
}
