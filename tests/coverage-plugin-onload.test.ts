import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makePlugin } from './helpers/plugin-harness';

let uninstall: () => void = () => undefined;

afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
});

describe('插件启动与卸载全链路', () => {
  it('onload 在最小宿主上也能把注册链路走完，onunload 收干净', async () => {
    uninstall = installDomStub();
    Object.assign(window as unknown as Record<string, unknown>, { setInterval, clearInterval });
    const app = makeApp({ adapter: new FakeAdapter() });
    const plugin = makePlugin(app);
    const vault = app.vault as unknown as Record<string, unknown>;
    vault.on = () => ({ unsubscribe: () => undefined });
    vault.getFiles = () => [];
    vault.getAbstractFileByPath = () => null;
    Object.assign(app as unknown as Record<string, unknown>, {
      plugins: { plugins: {} },
      setting: { open: () => undefined, openTabById: () => undefined },
      workspace: { ...(app.workspace as unknown as Record<string, unknown>), onLayoutReady: (cb: () => void) => cb(), openLinkText: async () => undefined },
    });
    plugin.loadData = async () => null;
    plugin.saveData = async () => undefined;
    plugin.resolveDataDir = async () => undefined;
    plugin.registerDomEvent = () => undefined;
    plugin.registerInterval = () => 0;
    plugin.registerMarkdownPostProcessor = () => undefined;
    plugin.registerExtensions = () => undefined;
    plugin.registerEditorExtension = () => undefined;
    plugin.registerHoverLinkSource = () => undefined;
    plugin.addSettingTab = () => undefined;
    plugin.registerView = () => undefined;
    plugin.registerEvent = () => undefined;
    plugin.register = () => undefined;
    plugin.addCommand = () => undefined;
    plugin.addRibbonIcon = () => ({});
    plugin.registerObsidianProtocolHandler = () => undefined;
    plugin.metadataCache = { on: () => ({ unsubscribe: () => undefined }) };
    await plugin.onload();
    expect(plugin.store).toBeTruthy();
    expect(plugin.repo).toBeTruthy();
    plugin.onunload();
    await plugin.shutdown();
    expect(plugin.surface).toBeNull();
  });
});