import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickJsonFile } from '../src/core/file-pick';

interface FakeInput {
  type: string;
  accept: string;
  files?: Array<{ name: string; text: () => Promise<string> }>;
  style: Record<string, string>;
  removed: number;
  appended: boolean;
  clicked: number;
  handlers: Record<string, () => void>;
  setCssProps: (p: Record<string, string>) => void;
  addEventListener: (name: string, fn: () => void) => void;
  remove: () => void;
  click: () => void;
}

function installDom(): { input: FakeInput; fire: (name: string) => void } {
  const input: FakeInput = {
    type: '',
    accept: '',
    style: {},
    removed: 0,
    appended: false,
    clicked: 0,
    handlers: {},
    setCssProps(p) {
      Object.assign(this.style, p);
    },
    addEventListener(name, fn) {
      this.handlers[name] = fn;
    },
    remove() {
      this.removed += 1;
    },
    click() {
      this.clicked += 1;
    },
  };
  const body = {
    appendChild(el: FakeInput) {
      el.appended = true;
      return el;
    },
  };
  const g = globalThis as unknown as Record<string, unknown>;
  g.document = { body };
  g.createEl = () => input;
  return { input, fire: (name) => input.handlers[name]?.() };
}

const g = globalThis as unknown as Record<string, unknown>;

afterEach(() => {
  delete g.document;
  delete g.createEl;
});

describe('pickJsonFile', () => {
  it('选中文件后返回名称与读取函数', async () => {
    const { input, fire } = installDom();
    const text = vi.fn(async () => '{"ok":true}');
    input.files = [{ name: '备份.json', text }];
    const promise = pickJsonFile();
    expect(input.type).toBe('file');
    expect(input.accept).toBe('.json,application/json');
    expect(input.style.display).toBe('none');
    expect(input.appended).toBe(true);
    expect(input.clicked).toBe(1);
    fire('change');
    const picked = await promise;
    expect(picked?.name).toBe('备份.json');
    await expect(picked?.text()).resolves.toBe('{"ok":true}');
    expect(text).toHaveBeenCalledOnce();
    expect(input.removed).toBe(1);
  });

  it('change 但没有文件时返回 null', async () => {
    const { fire } = installDom();
    const promise = pickJsonFile();
    fire('change');
    await expect(promise).resolves.toBeNull();
  });

  it('cancel 返回 null', async () => {
    const { input, fire } = installDom();
    const promise = pickJsonFile();
    fire('cancel');
    await expect(promise).resolves.toBeNull();
    expect(input.removed).toBe(1);
  });

  it('重复触发只结算一次，移除也只做一次', async () => {
    const { input, fire } = installDom();
    input.files = [{ name: 'a.json', text: async () => 'a' }];
    const promise = pickJsonFile();
    fire('change');
    fire('cancel');
    fire('change');
    await expect(promise).resolves.toMatchObject({ name: 'a.json' });
    expect(input.removed).toBe(1);
  });
});