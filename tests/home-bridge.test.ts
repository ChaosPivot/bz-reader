/**
 * bz home 探测（data/home-bridge.ts）
 *
 * 设置页要画「未安装 / 已安装未启用 / 已启用」三态，还要决定
 * 「打开上岛设置」这颗按钮出不出来。跨插件探测最容易「看起来能用」，
 * 所以三态、版本号、能力判定和失败兜底都在这里钉死。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  HOME_PLUGIN_ID,
  homeInstallState,
  homeIslandSettingsReady,
  homePluginVersion,
  homeSnapshot,
  openHomeIslandSettings,
} from '../src/data/home-bridge';

/* Node 测试环境没有 window；桥接层用 window.setInterval 等 bz home 面板挂载。 */
beforeAll(() => {
  (globalThis as any).window = {
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
  };
});

afterAll(() => {
  delete (globalThis as any).window;
});

describe('homeInstallState：未安装 / 已安装未启用 / 已启用', () => {
  it('插件实例在 = 已启用', () => {
    const app = {
      plugins: {
        plugins: { 'bz-home': { openIslandSettings: () => undefined } },
        manifests: {},
        enabledPlugins: new Set<string>(),
      },
    } as any;
    expect(homeInstallState(app)).toBe('enabled');
  });

  it('插件目录里有清单、但没加载 = 已安装未启用', () => {
    const app = {
      plugins: { plugins: {}, manifests: { 'bz-home': { id: 'bz-home' } }, enabledPlugins: new Set() },
    } as any;
    expect(homeInstallState(app)).toBe('disabled');
  });

  /* 2026-12-21：插件目录删了、community-plugins.json 里的名字没清干净，
     启用名单会残留一个已卸载插件的 id——不能凭它说「已安装」。 */
  it('启用名单里残留名字、但清单里没有（已卸载）= 未安装', () => {
    const app = {
      plugins: { plugins: {}, manifests: {}, enabledPlugins: new Set(['bz-home']) },
    } as any;
    expect(homeInstallState(app)).toBe('missing');
  });

  it('启用名单是数组时残留也不算已安装', () => {
    const app = { plugins: { plugins: {}, manifests: {}, enabledPlugins: ['bz-home'] } } as any;
    expect(homeInstallState(app)).toBe('missing');
  });

  it('宿主里什么都没有 = 未安装', () => {
    expect(homeInstallState({ plugins: {} } as any)).toBe('missing');
    expect(homeInstallState({} as any)).toBe('missing');
    expect(homeInstallState(undefined)).toBe('missing');
  });

  it('插件 id 固定为 bz-home', () => {
    expect(HOME_PLUGIN_ID).toBe('bz-home');
  });
});

describe('homePluginVersion：版本号只用于显示', () => {
  it('优先读宿主清单里的版本', () => {
    const app = {
      plugins: {
        plugins: { 'bz-home': { manifest: { version: '0.1.0' } } },
        manifests: { 'bz-home': { version: '0.2.1' } },
      },
    } as any;
    expect(homePluginVersion(app)).toBe('0.2.1');
  });

  it('清单没有时退回插件实例自己的 manifest', () => {
    const app = {
      plugins: { plugins: { 'bz-home': { manifest: { version: '0.2.0' } } }, manifests: {} },
    } as any;
    expect(homePluginVersion(app)).toBe('0.2.0');
  });

  it('都没有时返回空串', () => {
    expect(homePluginVersion({ plugins: {} } as any)).toBe('');
    expect(homePluginVersion(undefined)).toBe('');
  });
});

describe('打开上岛设置：有接口才亮，失败不抛错', () => {
  it('插件暴露 openIslandSettings 才算支持', () => {
    const app = {
      plugins: { plugins: { 'bz-home': { openIslandSettings: () => undefined } } },
    } as any;
    expect(homeIslandSettingsReady(app)).toBe(true);
  });

  it('老版本没有这一项 = 不支持', () => {
    const app = { plugins: { plugins: { 'bz-home': {} } } } as any;
    expect(homeIslandSettingsReady(app)).toBe(false);
    expect(homeIslandSettingsReady(undefined)).toBe(false);
  });

  it('调用成功返回 true', () => {
    const open = vi.fn();
    const app = { plugins: { plugins: { 'bz-home': { openIslandSettings: open } } } } as any;
    expect(openHomeIslandSettings(app)).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('没装 / 没启用 / 老版本：返回 false，不抛错', () => {
    expect(openHomeIslandSettings({ plugins: { plugins: {} } } as any)).toBe(false);
    expect(openHomeIslandSettings(undefined)).toBe(false);
  });

  it('门面内部抛错也被吞掉，只返回 false', () => {
    const app = {
      plugins: {
        plugins: {
          'bz-home': {
            openIslandSettings: () => {
              throw new Error('boom');
            },
          },
        },
      },
    } as any;
    expect(openHomeIslandSettings(app)).toBe(false);
  });

  it('入口面板没开：先叫起面板，runtime 就绪后再转发', () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn();
      let runtime: unknown = null;
      const execute = vi.fn(() => true);
      const app = {
        plugins: { plugins: { 'bz-home': { openIslandSettings: open, mainRuntime: () => runtime } } },
        commands: { executeCommandById: execute },
      } as any;
      expect(openHomeIslandSettings(app)).toBe(true);
      expect(execute).toHaveBeenCalledWith('bz-home:open');
      expect(open).not.toHaveBeenCalled();
      runtime = {};
      vi.advanceTimersByTime(60);
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('等不到 runtime：只调一次，失败回调收到结果', () => {
    vi.useFakeTimers();
    try {
      const open = vi.fn(() => {
        throw new Error('boom');
      });
      const onFailed = vi.fn();
      const app = {
        plugins: { plugins: { 'bz-home': { openIslandSettings: open, mainRuntime: () => null } } },
        commands: { executeCommandById: () => true },
      } as any;
      expect(openHomeIslandSettings(app, onFailed)).toBe(true);
      vi.advanceTimersByTime(1200);
      expect(open).toHaveBeenCalledTimes(1);
      expect(onFailed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('叫面板的命令不可用：直接调，交回结果', () => {
    const open = vi.fn();
    const app = {
      plugins: { plugins: { 'bz-home': { openIslandSettings: open, mainRuntime: () => null } } },
      commands: { executeCommandById: () => false },
    } as any;
    expect(openHomeIslandSettings(app)).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('homeSnapshot：设置页只拿这几个值', () => {
  it('三态、版本、能力一次给齐', () => {
    const app = {
      plugins: {
        plugins: { 'bz-home': { openIslandSettings: () => undefined } },
        manifests: { 'bz-home': { version: '0.2.1' } },
      },
    } as any;
    expect(homeSnapshot(app)).toEqual({ state: 'enabled', version: '0.2.1', island: true });
  });

  it('未安装时也给结构，不返回 undefined', () => {
    expect(homeSnapshot(undefined)).toEqual({ state: 'missing', version: '', island: false });
  });
});