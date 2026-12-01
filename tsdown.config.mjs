// tsdown 配置：dsh-session-overlay 只保留两个入口。
//   1) client → lib/client.js：DSH 浏览器插件（window.__ModuleLoader__ 形态，react/@deepseek-ai 外置）
//   2) index  → lib/index.js：宿主半边（ESM，由 DSH Loader import）
// 上游的 standalone / app / chat-panel 三个入口随宠物功能一并移除。
import { defineConfig } from 'tsdown';

const shared = {
  format: ['esm'],
  platform: 'node',
  target: 'es2020',
  dts: false,
  outDir: 'lib',
  clean: true,
};

export default defineConfig([
  {
    ...shared,
    entry: { client: 'src/client/card-desktop.ts' },
    external: [/^@deepseek-ai\//, /^@electron\//, /^node:/],
    // DSH 会把 lib/client.js 当经典脚本加载，HMR 换 rev 时同一页面会再执行一次，
    // 顶层声明落到全局词法作用域会 SyntaxError，因此整份产物包一层 IIFE。
    outputOptions: { banner: ';(()=>{', footer: '})();' },
  },
  {
    ...shared,
    entry: { index: 'src/host/card-plugin.ts' },
    external: [/^@deepseek-ai\//, /^@electron\//, /^node:/],
  },
]);
