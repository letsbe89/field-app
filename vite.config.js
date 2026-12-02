import { defineConfig } from 'vite';

// 포탈과 네트워크로 연결하지 않는다. 정적 파일만 배포하면 된다.
export default defineConfig({
  base: './', // 어느 경로에 올려도 동작
  server: { host: true, port: 5175 },
  build: { target: 'es2020' },
});
