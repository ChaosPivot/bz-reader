import { describe, expect, it } from 'vitest';
import {
  getShelfPro,
  getShelfSource,
  notifyShelf,
  setShelfProActions,
  setShelfSource,
  subscribeShelf,
} from '../src/view/shelf-state';

describe('书架状态', () => {
  it('订阅、通知与读写', () => {
    let hits = 0;
    const off = subscribeShelf(() => {
      hits += 1;
    });
    const bad = subscribeShelf(() => {
      throw new Error('坏订阅者');
    });
    notifyShelf();
    expect(hits).toBe(1);
    off();
    bad();
    notifyShelf();
    expect(hits).toBe(1);
    setShelfSource({} as never);
    setShelfProActions({} as never);
    expect(getShelfSource()).not.toBeNull();
    expect(getShelfPro()).not.toBeNull();
  });
});