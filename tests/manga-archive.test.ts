import { describe, expect, it } from 'vitest';

import {
  ComicArchive,
  comicInfoName,
  comicPageNames,
  imageMime,
  isImageName,
  isNoiseEntry,
  parseZipDirectory,
  type ZipEntry,
} from '../src/engine/manga/archive';

interface ZipFile {
  name: string;
  data: number[];
  method?: number;
  extra?: string;
  comment?: string;
}

/** 按 zip 规范拼一个只有中央目录/本地头的最小包（method 0 = store） */
function buildZip(files: ZipFile[]): ArrayBuffer {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = enc.encode(file.name);
    const extra = enc.encode(file.extra ?? '');
    const comment = enc.encode(file.comment ?? '');
    const data = new Uint8Array(file.data);
    const method = file.method ?? 0;

    const local = new Uint8Array(30 + name.length + extra.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, extra.length, true);
    local.set(name, 30);
    local.set(extra, 30 + name.length);
    local.set(data, 30 + name.length + extra.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length + extra.length + comment.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint16(32, comment.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    central.set(extra, 46 + name.length);
    central.set(comment, 46 + name.length + extra.length);
    centrals.push(central);

    offset += local.length;
  }

  const cd = centrals.reduce((n, c) => n + c.length, 0);
  const total = locals.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total + cd + 22);
  let at = 0;
  for (const local of locals) {
    out.set(local, at);
    at += local.length;
  }
  const cdOffset = at;
  for (const central of centrals) {
    out.set(central, at);
    at += central.length;
  }
  const ev = new DataView(out.buffer);
  ev.setUint32(at, 0x06054b50, true);
  ev.setUint16(at + 8, files.length, true);
  ev.setUint16(at + 10, files.length, true);
  ev.setUint32(at + 12, cd, true);
  ev.setUint32(at + 16, cdOffset, true);
  return out.buffer;
}

const zip = buildZip([
  { name: 'comic/ch1/p10.jpg', data: [10, 10, 10] },
  { name: 'comic/ch1/p2.jpg', data: [2, 2, 2] },
  { name: 'comic/ch2/p1.png', data: [1, 1, 1] },
  { name: 'comic/ComicInfo.xml', data: [60, 120, 62] },
  { name: '__MACOSX/._comic', data: [0] },
  { name: 'comic/notes.txt', data: [65] },
]);

describe('漫画压缩包解析', () => {
  it('读中央目录，名字/大小/本地数据偏移正确', () => {
    const entries = parseZipDirectory(zip);
    expect(entries).toHaveLength(6);
    expect(entries[0]).toMatchObject({ name: 'comic/ch1/p10.jpg', method: 0, size: 3 });
    expect(entries[0]!.dataOffset).toBeGreaterThan(0);
    expect(entries[1]!.name).toBe('comic/ch1/p2.jpg');
  });

  it('坏包与空包给出明确错误', () => {
    expect(() => parseZipDirectory(new ArrayBuffer(4))).toThrow('not a zip archive');
  });

  it('页清单只留图片、去资源叉、按自然序排', () => {
    const pages = comicPageNames(parseZipDirectory(zip));
    expect(pages).toEqual(['comic/ch1/p2.jpg', 'comic/ch1/p10.jpg', 'comic/ch2/p1.png']);
  });

  it('ComicInfo 可藏在子目录；扩展名与噪音判断', () => {
    expect(comicInfoName(parseZipDirectory(zip))).toBe('comic/ComicInfo.xml');
    expect(comicInfoName([])).toBeNull();
    expect(isImageName('A.JPG')).toBe(true);
    expect(isImageName('a.txt')).toBe(false);
    expect(isNoiseEntry('__MACOSX/a')).toBe(true);
    expect(isNoiseEntry('a/.DS_Store')).toBe(true);
    expect(isNoiseEntry('a/._b')).toBe(true);
    expect(isNoiseEntry('a/')).toBe(true);
    expect(isNoiseEntry('a/b.jpg')).toBe(false);
  });

  it('MIME 按后缀猜，未知回退 jpeg', () => {
    expect(imageMime('a.png')).toBe('image/png');
    expect(imageMime('a.gif')).toBe('image/gif');
    expect(imageMime('a.webp')).toBe('image/webp');
    expect(imageMime('a.svg')).toBe('image/svg+xml');
    expect(imageMime('a.bmp')).toBe('image/bmp');
    expect(imageMime('a.avif')).toBe('image/avif');
    expect(imageMime('a.unknown')).toBe('image/jpeg');
  });
});

describe('ComicArchive 句柄', () => {
  const archive = new ComicArchive(zip);

  it('页数、分组与目录自然序', () => {
    expect(archive.count).toBe(3);
    expect(archive.pages).toEqual(['comic/ch1/p2.jpg', 'comic/ch1/p10.jpg', 'comic/ch2/p1.png']);
    expect(archive.groups).toEqual([
      { label: 'ch1', page: 0 },
      { label: 'ch2', page: 2 },
    ]);
    expect(ComicArchive.compare).toBeTypeOf('function');
  });

  it('blob 只取单张、text 读文本、cover 取第一张', async () => {
    const blob = await archive.blob('comic/ch1/p2.jpg');
    expect(blob?.type).toBe('image/jpeg');
    expect(Array.from(new Uint8Array(await blob!.arrayBuffer()))).toEqual([2, 2, 2]);

    const text = await archive.text('comic/ComicInfo.xml');
    expect(text.startsWith('<x')).toBe(true);
    const cover = await archive.cover();
    expect(cover).toBeTruthy();
  });

  it('未知条目、坏偏移、未知压缩方法都返回 null', async () => {
    expect(await archive.blob('nope.jpg')).toBeNull();

    const bad = new ComicArchive(buildZip([{ name: 'a.jpg', data: [1], method: 99 }]));
    expect(await bad.blob('a.jpg')).toBeNull();
    expect(await bad.text('a.jpg')).toBe('');

    const empty = new ComicArchive(buildZip([]));
    expect(empty.count).toBe(0);
    expect(await empty.cover()).toBeNull();
  });

  it('deflate 条目经浏览器流解压', async () => {
    const raw = new TextEncoder().encode('hello'.repeat(20));
    const compressed = new Uint8Array(
      await new Response(
        new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw')),
      ).arrayBuffer(),
    );
    const compressedZip = buildZip([{ name: 'a.txt', data: Array.from(compressed), method: 8 }]);
    const a = new ComicArchive(compressedZip);
    const text = await a.text('a.txt');
    expect(text).toBe('hello'.repeat(20));
  });

  it('目录项缺本地头时 dataOffset = -1，页清单会跳过', () => {
    const broken = buildZip([{ name: 'a.jpg', data: [1] }]);
    const bytes = new Uint8Array(broken.slice(0));
    bytes[0] = 0; // 破坏本地头签名
    const entries: ZipEntry[] = parseZipDirectory(bytes.buffer);
    expect(entries[0]!.dataOffset).toBe(-1);
    expect(comicPageNames(entries)).toEqual([]);
  });
});