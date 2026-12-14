/**
 * bz home 门面（data/home-bridge.ts）
 *
 * 与 bz review 同一套判据：插件实例在 = 已启用；宿主清单 / 启用名单里有
 * = 已安装未启用；都没有 = 未安装。只读宿主内部对象，不触发加载。
 *
 * 「打开上岛设置」是 bz home 0.2 起才有的能力，按 typeof 逐项判，
 * 老版本就藏起按钮，不拿版本号猜。
 */
import type { App } from 'obsidian';

/** bz home 的插件 id（目录名可以改，id 不会） */
export const HOME_PLUGIN_ID = 'bz-home';

/** missing = 没装；disabled = 装了没启用；enabled = 实例在 */
export type HomeInstallState = 'enabled' | 'disabled' | 'missing';

type HomeApp = {
  plugins?: {
    getPlugin?: (id: string) => unknown;
    plugins?: Record<string, unknown>;
    manifests?: Record<string, { version?: string }>;
    enabledPlugins?: Set<string> | string[];
  };
};

function pluginsOf(app: App | null | undefined): NonNullable<HomeApp['plugins']> | null {
  return (app as HomeApp | null | undefined)?.plugins ?? null;
}

/** bz home 的插件实例；拿不到一律返回 null，不抛错 */
export function homePluginInstance(app: App | null | undefined): Record<string, unknown> | null {
  const plugins = pluginsOf(app);
  if (!plugins) return null;
  try {
    /* getPlugin 是较新的官方口子；拿不到就退回 plugins 表 */
    const viaGetter = typeof plugins.getPlugin === 'function' ? plugins.getPlugin(HOME_PLUGIN_ID) : null;
    const raw = viaGetter ?? plugins.plugins?.[HOME_PLUGIN_ID] ?? null;
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 三态：每次现探，不缓存——装完 / 启用后重进设置页就能看到新状态 */
export function homeInstallState(app: App | null | undefined): HomeInstallState {
  if (!app) return 'missing';
  if (homePluginInstance(app)) return 'enabled';
  const plugins = pluginsOf(app);
  /* manifest 在、实例不在，就是装了没启用 */
  if (plugins?.manifests?.[HOME_PLUGIN_ID]) return 'disabled';
  /* 启用名单里有、但没加载起来（加载失败 / 正重启）也算已安装未启用 */
  const enabled = plugins?.enabledPlugins;
  if (Array.isArray(enabled)) {
    if (enabled.includes(HOME_PLUGIN_ID)) return 'disabled';
  } else if (enabled && typeof enabled.has === 'function') {
    if (enabled.has(HOME_PLUGIN_ID)) return 'disabled';
  }
  return 'missing';
}

/** 版本号只用于显示：优先宿主清单，其次插件实例自己的 manifest */
export function homePluginVersion(app: App | null | undefined): string {
  const plugins = pluginsOf(app);
  const fromManifest = plugins?.manifests?.[HOME_PLUGIN_ID]?.version;
  if (typeof fromManifest === 'string' && fromManifest) return fromManifest;
  const own = (homePluginInstance(app) as { manifest?: { version?: unknown } } | null)?.manifest;
  return typeof own?.version === 'string' ? own.version : '';
}

/** bz home 有没有「打开灵动岛设置」这个出口（老版本没有） */
export function homeIslandSettingsReady(app: App | null | undefined): boolean {
  const plugin = homePluginInstance(app);
  return typeof plugin?.openIslandSettings === 'function';
}

/**
 * 让 bz home 打开它自己的灵动岛设置。
 *
 * bz home 的 `openIslandSettings()` 只对「已经开着的入口面板」生效；面板没开时
 * 它自己会弹一句「先在入口面板里打开设置」。用户从 reader 设置页点这颗按钮，
 * 要的是直接看到上岛设置，所以先叫起面板，等它的 runtime 出现再转发——
 * 1 秒等不到就交给 bz home 自己提示，不在这里抛错。
 *
 * 返回**是否真的转交出去**：false 时调用方提示一句，不抛错。
 */
export function openHomeIslandSettings(
  app: App | null | undefined,
  onFailed?: () => void,
): boolean {
  const plugin = homePluginInstance(app) as
    | { openIslandSettings?: () => void; mainRuntime?: () => unknown }
    | null;
  const fn = plugin?.openIslandSettings;
  if (!plugin || typeof fn !== 'function') return false;
  const invoke = (): boolean => {
    try {
      fn.call(plugin);
      return true;
    } catch {
      return false;
    }
  };
  const runtimeReady = (): boolean => {
    try {
      return !!plugin.mainRuntime?.();
    } catch {
      return false;
    }
  };
  try {
    /* 老版本没有 mainRuntime，判断不了面板状态：直接调，让它自己处理 */
    if (typeof plugin.mainRuntime !== 'function' || runtimeReady()) {
      return invoke();
    }
    const commands = (app as { commands?: { executeCommandById?: (id: string) => boolean } } | null | undefined)
      ?.commands;
    if (!commands?.executeCommandById?.('bz-home:open')) {
      /* 命令不可用（更老的版本）：直接调，至少给出它自己的提示 */
      return invoke();
    }
    let tries = 0;
    let timer = 0;
    const tick = (): void => {
      tries += 1;
      if (runtimeReady() || tries >= 20) {
        window.clearInterval(timer);
        if (!invoke()) onFailed?.();
      }
    };
    timer = window.setInterval(tick, 50);
    return true;
  } catch {
    return false;
  }
}

/** 设置页只拿这几个值，不把插件实例递给渲染层 */
export interface HomeSnapshot {
  state: HomeInstallState;
  version: string;
  /** 支不支持「打开上岛设置」 */
  island: boolean;
}

export function homeSnapshot(app: App | null | undefined): HomeSnapshot {
  return {
    state: homeInstallState(app),
    version: homePluginVersion(app),
    island: homeIslandSettingsReady(app),
  };
}
