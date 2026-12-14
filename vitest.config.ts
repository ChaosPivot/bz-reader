import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 构建期用 esbuild 的 define 注入这个标志；测试里必须有同一个名字，
  // 否则任何走到 `if (__BZ_READER_PRO__)` 的模块都会在 node 里抛 ReferenceError。
  define: {
    __BZ_READER_PRO__: 'true',
    __BZ_DEV__: 'true',
    __BZ_BUILD_TAG__: '"test"',
  },
  // 赞赏码是构建期 dataurl 内联的 png（esbuild 的 loader，见 esbuild.config.mjs）。
  // 测试里也要能 import：assetsInclude 让 Vite 当资源处理、返回一个路径字符串，
  // 不会去解析二进制。断言只看结构，不看 src 的内容。
  assetsInclude: ['**/*.png'],
  resolve: {
    // obsidian 只有类型没有运行时（main 为空），运行时 import 它会解析失败。
    // 凡是 import 了 Notice / Platform 的模块（core/notice、core/mobile）走这个替身。
    alias: {
      obsidian: fileURLToPath(new URL('./tests/helpers/obsidian-stub.ts', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // vendor/foliate 在模块顶层读 NodeFilter 等 DOM 常量，import 前先补上
    setupFiles: ['tests/helpers/globals-stub.ts'],
    environment: 'node',
    globals: false,
    restoreMocks: true,
    // 覆盖率跑法会多起一层 V8 采集；全库扫描类用例（no-hardcoded-zh）在满载时
    // 会顶到 20s 默认上限。放宽到 40s，避免门禁因机器负载偶发超时。
    testTimeout: 40000,
    // 440 个测试文件默认会各起一个 worker；覆盖率模式下并发峰值会把
    // 机器顶到 fork 失败（ChildProcess.emit / 63 errors）。压到 8 路，
    // 让门禁在本地稳定跑完。
    maxWorkers: 8,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'json-summary', 'text'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 52.8,
        statements: 51.5,
        functions: 55.8,
        branches: 50.2,
        'src/core/file-pick.ts': { lines: 100, statements: 100, functions: 100, branches: 100 },
        'src/data/tts-request.ts': { lines: 100, statements: 100, functions: 100, branches: 100 },
      },
    },
  },
});
