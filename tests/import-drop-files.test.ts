import { describe, expect, it } from 'vitest';
import type { BookFormat } from '../src/data/schema';
import { pickImportableFiles } from '../src/data/importer';

const FORMATS: BookFormat[] = ['epub', 'txt', 'mobi', 'azw3', 'fb2', 'cbz', 'pdf'];

function file(name: string): File {
  return new File(['x'], name);
}

/**
 * 问题2：整页拖入导入。拖到导入页的文件要先按插件支持格式过滤，
 * 不认识的格式忽略，不误导入；保持原顺序。
 */
describe('拖入文件过滤', () => {
  it('只保留支持格式，忽略图片 / 压缩包等其它文件，顺序不变', () => {
    const files = [
      file('a.epub'),
      file('cover.png'),
      file('b.pdf'),
      file('notes.zip'),
      file('c.txt'),
      file('d.mobi'),
      file('e.azw3'),
      file('f.fb2'),
      file('g.cbz'),
    ];
    const picked = pickImportableFiles(files, FORMATS);
    expect(picked.map((f) => f.name)).toEqual(['a.epub', 'b.pdf', 'c.txt', 'd.mobi', 'e.azw3', 'f.fb2', 'g.cbz']);
  });

  it('大写扩展名同样识别', () => {
    const picked = pickImportableFiles([file('A.EPUB'), file('B.PDF')], FORMATS);
    expect(picked.map((f) => f.name)).toEqual(['A.EPUB', 'B.PDF']);
  });

  it('没有支持格式时返回空数组', () => {
    expect(pickImportableFiles([file('a.png'), file('b.zip'), file('c')], FORMATS)).toEqual([]);
  });
});
