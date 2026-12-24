import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { App } from 'obsidian';
import { glyphOf, toRow } from '../src/shell/adapt';
import { coverHtml } from '../src/shell/render/html';
import { makeBook } from '../src/data/book-repo';

const app = { vault: { adapter: { getResourcePath: () => '' } } } as unknown as App;

describe('base 书封面完整名称', () => {
  it('普通书封面仍取前两字题签，base 书用完整名称', () => {
    expect(glyphOf('我的收藏')).toBe('我的');
    expect(glyphOf('我的收藏', true)).toBe('我的收藏');
    expect(glyphOf('红楼梦（人文社权威定本）', true)).toBe('红楼梦（人文社权威定本）');
  });

  it('base 书行数据与封面 HTML 显示完整名称，并带 is-basecov 类', () => {
    const row = toRow(app, makeBook('400-项目笔记/440-任务看板/我的收藏.base', 'base'));
    expect(row.base).toBe(true);
    expect(row.glyph).toBe('我的收藏');
    const html = coverHtml(row);
    expect(html).toContain('is-basecov');
    expect(html).toContain('>我的收藏<');
  });

  it('普通书行数据不带 base 标记，封面仍是两字题签', () => {
    const row = toRow(app, makeBook('Books/我的收藏.md', 'epub'));
    expect(row.base).toBe(false);
    expect(row.glyph).toBe('我的');
    const html = coverHtml(row);
    expect(html).not.toContain('is-basecov');
  });

  it('base 封面样式按完整名称换列，并给书单行小封面收窄字号', () => {
    const common = readFileSync(
      fileURLToPath(new URL('../src/shell/styles/common.css', import.meta.url)),
      'utf8',
    );
    expect(common).toMatch(/\.bzs-cov\.is-basecov \.ct\s*\{[^}]*writing-mode:\s*vertical-rl/);
    expect(common).toMatch(/\.bzs-cov\.is-basecov \.ct\s*\{[^}]*max-height:/);
    const study = readFileSync(
      fileURLToPath(new URL('../src/shell/styles/study.css', import.meta.url)),
      'utf8',
    );
    expect(study).toMatch(/\.bzs-bkrow2 \.bzs-cov\.is-basecov \.ct\s*\{[^}]*font-size:\s*9px/);
  });
});
