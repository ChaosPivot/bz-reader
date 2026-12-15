import { describe, expect, it } from 'vitest';
import { viewSidebar } from '../src/shell/render/sidebar';

describe('侧栏空态', () => {
  it('书签与划线为空时给出空态', () => {
    const book = {
      id: 'b',
      meta: { title: '书', author: '' },
      notes: { bookmarks: [], highlights: [], excerpts: [] },
    };
    const bm = viewSidebar({ book, tab: 'bookmarks' } as never);
    const hl = viewSidebar({ book, tab: 'highlights' } as never);
    expect(bm).toContain('bzs-empty');
    expect(hl).toContain('bzs-empty');
  });
});