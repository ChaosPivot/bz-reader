import { beforeEach, describe, expect, it } from 'vitest';
import {
  cacheKey,
  cachePrefix,
  cachedSegmentCount,
  pickEvictions,
  TtsCache,
} from '../src/data/tts-cache';

class FakeRequest<T = unknown> {
  result: T = undefined as T;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: ((e: { oldVersion: number }) => void) | null = null;
  transaction: FakeTx | null = null;
}

class FakeStore {
  map = new Map<string, unknown>();
  clear() { this.map.clear(); }
  get(k: string) { const r = new FakeRequest(); r.result = this.map.get(k); queueMicrotask(() => r.onsuccess?.()); return r; }
  put(v: { key: string }) { this.map.set(v.key, v); const r = new FakeRequest(); queueMicrotask(() => r.onsuccess?.()); return r; }
  delete(k: string) { this.map.delete(k); }
  getAll() { const r = new FakeRequest(); r.result = [...this.map.values()]; queueMicrotask(() => r.onsuccess?.()); return r; }
  getAllKeys() { const r = new FakeRequest(); r.result = [...this.map.keys()]; queueMicrotask(() => r.onsuccess?.()); return r; }
}

class FakeTx {
  constructor(private db: FakeDb, private names: string[]) {}
  objectStore(name: string) { return this.db.stores.get(name)!; }
}

class FakeDb {
  stores = new Map<string, FakeStore>();
  objectStoreNames = { contains: (n: string) => this.stores.has(n) };
  createObjectStore(n: string) { this.stores.set(n, new FakeStore()); return this.stores.get(n)!; }
  transaction(names: string | string[]) {
    const tx = new FakeTx(this, Array.isArray(names) ? names : [names]);
    this.lastTx = tx;
    return tx;
  }
  lastTx: FakeTx | null = null;
}

const dbs: FakeDb[] = [];

function installIndexedDb() {
  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const db = new FakeDb();
      dbs.push(db);
      const req = new FakeRequest<FakeDb>();
      req.result = db;
      req.transaction = { objectStore: (n: string) => db.stores.get(n)! } as never;
      queueMicrotask(() => {
        req.onupgradeneeded?.({ oldVersion: 0 });
        req.onsuccess?.();
      });
      return req;
    },
  };
}

beforeEach(() => {
  dbs.length = 0;
  installIndexedDb();
});

describe('TTS 缓存键与淘汰', () => {
  it('cacheKey / prefix / 已备段数', () => {
    const a = cacheKey('b1', 'v', '你好');
    const b = cacheKey('b1', 'v', '你好');
    expect(a).toBe(b);
    expect(cacheKey('', 'v', '')).toContain('book|v|0');
    expect(cachePrefix('b1', 'v')).toBe('b1|v|');
    expect(cachePrefix('', 'v')).toBe('book|v|');

    const keys = new Set([a]);
    expect(cachedSegmentCount(keys, (t) => cacheKey('b1', 'v', t), ['你好', '别的', '你好'])).toBe(2);
  });

  it('pickEvictions：不超、超了从旧到新、保 keepKey、负数当 0', () => {
    const rows = [
      { key: 'old', bytes: 50, at: 1 },
      { key: 'new', bytes: 50, at: 3 },
      { key: 'mid', bytes: 50, at: 2 },
    ];
    expect(pickEvictions(rows, 200)).toEqual([]);
    expect(pickEvictions(rows, 100, 60)).toEqual(['old', 'mid', 'new']);
    expect(pickEvictions(rows, 0, 10, 'old')).toEqual(['mid', 'new']);
    expect(pickEvictions([{ key: 'a', bytes: -5, at: 1 }], 10, -1)).toEqual([]);
  });
});

describe('TtsCache 读写', () => {
  it('写入、命中刷新、统计、前缀与清空', async () => {
    const cache = new TtsCache();
    const key = cacheKey('b1', 'v', '一段');
    expect(await cache.get(key)).toBeNull();

    await cache.put(key, new ArrayBuffer(8), 1000);
    expect(await cache.stats()).toEqual({ count: 1, bytes: 8 });
    expect(await cache.keysWithPrefix('b1|v|')).toEqual(new Set([key]));
    expect(await cache.keysWithPrefix('other')).toEqual(new Set());

    const got = await cache.get(key);
    expect(got?.byteLength).toBe(8);

    await cache.put('b1|v|2', new ArrayBuffer(100), 50);
    expect((await cache.stats()).count).toBe(1);
    expect(await cache.keysWithPrefix('b1|v|')).toEqual(new Set(['b1|v|2']));

    await cache.put('zero', new ArrayBuffer(0), 100);
    expect((await cache.stats()).count).toBe(1);

    await cache.clear();
    expect(await cache.stats()).toEqual({ count: 0, bytes: 0 });
  });

  it('数据库不可用或坏掉时全部安全降级', async () => {
    (globalThis as { indexedDB?: unknown }).indexedDB = undefined;
    const cache = new TtsCache();
    expect(await cache.get('x')).toBeNull();
    await cache.put('x', new ArrayBuffer(1), 10);
    await cache.clear();
    expect(await cache.stats()).toEqual({ count: 0, bytes: 0 });
    expect(await cache.keysWithPrefix('x')).toEqual(new Set());

    installIndexedDb();
    const cache2 = new TtsCache();
    await cache2.put('a', new ArrayBuffer(2), 10);
    const db = dbs[0];
    db.transaction = () => { throw new Error('closed'); };
    expect(await cache2.get('a')).toBeNull();
    await cache2.put('b', new ArrayBuffer(2), 10);
    await cache2.clear();
    expect(await cache2.stats()).toEqual({ count: 0, bytes: 0 });
    expect(await cache2.keysWithPrefix('a')).toEqual(new Set());
  });

  it('open 抛错也返回 null', async () => {
    (globalThis as { indexedDB?: unknown }).indexedDB = { open: () => { throw new Error('blocked'); } };
    const cache = new TtsCache();
    expect(await cache.get('x')).toBeNull();
  });
});