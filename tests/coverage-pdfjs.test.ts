// @vitest-environment jsdom
import './helpers/globals-stub';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/build/pdf.mjs', () => ({ default: { name: 'pdfjs' } }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs', () => ({ WorkerMessageHandler: { name: 'worker' } }));

import { installModernBuiltins, installPromiseWithResolvers, loadPdfjs } from '../src/engine/pdf/pdfjs';

const saved = {
  withResolvers: (Promise as { withResolvers?: unknown }).withResolvers,
  try: (Promise as { try?: unknown }).try,
  getOrInsert: (Map.prototype as { getOrInsert?: unknown }).getOrInsert,
  getOrInsertComputed: (Map.prototype as { getOrInsertComputed?: unknown }).getOrInsertComputed,
  toHex: (Uint8Array.prototype as { toHex?: unknown }).toHex,
  toBase64: (Uint8Array.prototype as { toBase64?: unknown }).toBase64,
  fromBase64: (Uint8Array as { fromBase64?: unknown }).fromBase64,
};

beforeEach(() => {
  delete (Promise as { withResolvers?: unknown }).withResolvers;
  delete (Promise as { try?: unknown }).try;
  delete (Map.prototype as { getOrInsert?: unknown }).getOrInsert;
  delete (Map.prototype as { getOrInsertComputed?: unknown }).getOrInsertComputed;
  delete (Uint8Array.prototype as { toHex?: unknown }).toHex;
  delete (Uint8Array.prototype as { toBase64?: unknown }).toBase64;
  delete (Uint8Array as { fromBase64?: unknown }).fromBase64;
});

afterEach(() => {
  Object.assign(Promise, { withResolvers: saved.withResolvers, try: saved.try });
  Object.assign(Map.prototype, { getOrInsert: saved.getOrInsert, getOrInsertComputed: saved.getOrInsertComputed });
  Object.assign(Uint8Array.prototype, { toHex: saved.toHex, toBase64: saved.toBase64 });
  Object.assign(Uint8Array, { fromBase64: saved.fromBase64 });
});

describe('pdf.js 门面', () => {
  it('补 Promise.withResolvers 并幂等', async () => {
    installPromiseWithResolvers();
    const first = (Promise as unknown as { withResolvers: () => never }).withResolvers;
    installPromiseWithResolvers();
    expect((Promise as unknown as { withResolvers: unknown }).withResolvers).toBe(first);

    const { promise, resolve, reject } = (Promise as unknown as {
      withResolvers: <T>() => { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
    }).withResolvers<string>();
    resolve('ok');
    await expect(promise).resolves.toBe('ok');

    const p2 = (Promise as unknown as {
      withResolvers: <T>() => { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
    }).withResolvers<number>();
    p2.reject(new Error('no'));
    await expect(p2.promise).rejects.toThrow('no');
  });

  it('补 Map / Promise.try / Uint8Array 编解码', async () => {
    installModernBuiltins();
    const map = new Map<string, number>();
    expect((map as unknown as { getOrInsert: (k: string, v: number) => number }).getOrInsert('a', 1)).toBe(1);
    expect((map as unknown as { getOrInsert: (k: string, v: number) => number }).getOrInsert('a', 2)).toBe(1);
    let called = 0;
    expect((map as unknown as {
      getOrInsertComputed: (k: string, f: (k: string) => number) => number;
    }).getOrInsertComputed('b', (k) => { called += 1; return k.length; })).toBe(1);
    expect((map as unknown as {
      getOrInsertComputed: (k: string, f: (k: string) => number) => number;
    }).getOrInsertComputed('b', () => 9)).toBe(1);
    expect(called).toBe(1);

    await expect((Promise as unknown as { try: (f: () => number) => Promise<number> }).try(() => 3)).resolves.toBe(3);
    await expect((Promise as unknown as { try: (f: () => number) => Promise<number> }).try(() => { throw new Error('sync'); }))
      .rejects.toThrow('sync');

    const bytes = new Uint8Array([0, 15, 255]);
    expect((bytes as unknown as { toHex: () => string }).toHex()).toBe('000fff');
    const b64 = (bytes as unknown as { toBase64: () => string }).toBase64();
    expect((Uint8Array as unknown as { fromBase64: (s: string) => Uint8Array }).fromBase64(b64)).toEqual(bytes);

    const big = new Uint8Array(70000).fill(65);
    expect((big as unknown as { toBase64: () => string }).toBase64().length).toBeGreaterThan(90000);
  });

  it('已有实现不覆盖', () => {
    (Map.prototype as { getOrInsert?: unknown }).getOrInsert = function getOrInsert() { return 'kept'; };
    (Uint8Array.prototype as { toHex?: unknown }).toHex = () => 'kept';
    installModernBuiltins();
    expect((new Map() as unknown as { getOrInsert: () => string }).getOrInsert()).toBe('kept');
    expect((new Uint8Array() as unknown as { toHex: () => string }).toHex()).toBe('kept');
  });

  it('懒加载 pdf.js 并挂 worker', async () => {
    const mod = await loadPdfjs();
    expect(mod).toBeTruthy();
    expect((window as { pdfjsWorker?: { WorkerMessageHandler: unknown } }).pdfjsWorker?.WorkerMessageHandler).toBeTruthy();
    const again = await loadPdfjs();
    expect(again).toBe(mod);
  });
});