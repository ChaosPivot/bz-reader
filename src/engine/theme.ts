/* ============================================================
 * bz-reader · 章节样式注入（engine/theme.ts）
 *
 * **全仓唯一的 `<style>` 注入点。** 别的文件不许自己造 style 标签：
 * 阅读器必须往 iframe 文档里写样式（书自带的 CSS 会覆盖一切宿主设置），
 * 这是 bz 硬约束「样式源只有 styles.css」的例外，范围仅限
 * foliate 渲染的 iframe 文档内部，不外溢到主窗口。
 *
 * 注入走 `paginator.setStyles(css)`，不用 document.createElement('style')——
 * 后者在重排时会累积成多个标签，越读越慢。
 * ============================================================ */
import { ACCENT_OPTIONS, FONT_FAMILIES, type AccentName, type ReaderPrefs } from '../data/prefs';
import { isMobileEnv } from '../core/mobile';
import { speechHighlightCss } from './speech-highlight';

export interface ResolvedTheme {
  textColor: string;
  bgColor: string;
  dark: boolean;
}

/** 宿主没给令牌时的兜底：不猜某个具体主题，只取中性明暗两档 */
const FALLBACK_LIGHT = { text: '#2e3338', bg: '#ffffff' };
const FALLBACK_DARK = { text: '#dcddde', bg: '#1e1e1e' };

function hostVar(style: CSSStyleDeclaration, ...names: string[]): string {
  for (const n of names) {
    const v = style.getPropertyValue(n).trim();
    if (v) return v;
  }
  return '';
}

/**
 * 书页配色 = 宿主配色。
 *
 * 唯一一处「书页不再自持颜色」的地方：正文底、正文色都读 Obsidian 的
 * --background-primary / --text-normal，明暗由 body.theme-dark 判定。
 * 自己写死颜色会跟用户的主题（尤其是社区主题）打架，读起来像嵌了个异类。
 *
 * 墨水屏模式（2026-12-09）：仍跟随宿主明暗，只是把两头压成纯黑纯白。
 * 不新增色板——纯黑白就是它在墨水屏上的全部意义。
 */
export function resolveTheme(eink = false): ResolvedTheme {
  const dark = document.body.classList.contains('theme-dark');
  if (eink) {
    return dark
      ? { textColor: '#ffffff', bgColor: '#000000', dark: true }
      : { textColor: '#000000', bgColor: '#ffffff', dark: false };
  }
  const style = getComputedStyle(document.body);
  const f = dark ? FALLBACK_DARK : FALLBACK_LIGHT;
  const text = hostVar(style, '--text-normal', '--bzr-text-1') || f.text;
  const bg = hostVar(style, '--background-primary', '--bzr-surface-0') || f.bg;
  return { textColor: text, bgColor: bg, dark };
}

/**
 * 宿主当前的正文字体栈。
 *
 * 书页在 iframe 里，宿主的 --font-text 跨不进去，所以「跟随 Obsidian」
 * 这一档必须在生成样式时把值读出来写死。读不到时返回空串——调用方据此
 * 不写 font-family，退回书自带字体，好过写一条无效的声明。
 */
export function hostFontFamily(): string {
  try {
    const style = getComputedStyle(document.body);
    const raw = style.getPropertyValue('--font-text').trim();
    const stack = raw && !/\bvar\(/.test(raw) ? raw : (style.fontFamily || '').trim();
    /* 这串要拼进 CSS：滤掉能改写结构的字符。残缺字体名最多显示不出字，
       放行分号花括号却能让一本书改掉整个阅读器的样式。 */
    return stack.replace(/[;{}<>\\:]/g, '').replace(/url\s*\(/gi, '').trim().slice(0, 500);
  } catch {
    return '';
  }
}

/**
 * 强调色 → 实际颜色。auto 读宿主的 --interactive-accent；
 * 自持档位按明暗取两档，暗底上不压暗色（那等于没画）。
 */
export function accentColor(accent: AccentName, dark: boolean): string {
  const opt = ACCENT_OPTIONS.find((a) => a.value === accent);
  if (!opt || opt.value === 'auto') {
    const v = getComputedStyle(document.body).getPropertyValue('--interactive-accent').trim();
    return v || (dark ? '#c8a464' : '#9a7434');
  }
  return dark ? opt.dark : opt.css;
}

/**
 * 生成注入 iframe 的 CSS。
 *
 * 全部 `!important`：EPUB 里 `p { color: #333 }` 这类写法极常见，
 * 不加的话「换主题没反应」——用户看到的是书没变，实际是我们被书压住了。
 *
 * 版式（原型 reader-v2「书是主角」一套）：
 *   - 章题（h1）居中、衬线字距，下面一条 34px 强调色短线——整章唯一的装饰
 *   - 次级标题（h2/h3）居中但不出线
 *   - 正文加 0.015em 字距（汉字可读性贴着排印下限给）
 *   - 首字下沉撤掉了（2026-11-03）：那是章题的装饰，不该替用户决定正文的第一个字长什么样
 */
export function buildChapterCSS(prefs: ReaderPrefs): string {
  /* 墨水屏：纯黑白、零动效、图像转灰。prefs 已经在 host 侧过完授权门控，
     到期后这里拿到的是 eink: false，书页会自己回到普通渲染。 */
  const eink = prefs.eink === true;
  const theme = resolveTheme(eink);
  const accent = eink
    ? theme.dark
      ? '#ffffff'
      : '#000000'
    : accentColor(prefs.accent, theme.dark);
  /* obsidian 档在宿主侧是 --font-text，但书页 iframe 读不到宿主变量：
     生成样式时把当前字体栈读出来写死，换主题时 refreshTheme 会重新生成。 */
  const family = prefs.fontFamily === 'obsidian'
    ? hostFontFamily()
    : FONT_FAMILIES.find((f) => f.value === prefs.fontFamily)?.css || '';
  const familyDecl = family ? `font-family: ${family} !important;` : '';
  const imgFilter = eink
    ? 'filter: grayscale(1) contrast(1.08);'
    : theme.dark
      ? 'filter: invert(1) hue-rotate(180deg);'
      : '';
  // 竖排写在 html 上，body 继承。foliate 引擎在每次章节装载时读 body 的
  // computed writing-mode 判定横竖（paginator.js 的 getDirection），而注入
  // 恰好发生在那次读取之前——所以竖排不需要任何引擎侧配合，改 prefs 重注即可。
  // 用 if 赋值而不是三元：dev 构建不开 minify，三元里的分支字符串会原样
  // 留在 base 包里，看起来像基础版漏了高级功能（历史坑 #3）。竖排是 pro 能力。
  let verticalDecl = '';
  if (__BZ_READER_PRO__ && prefs.layout === 'vertical') {
    verticalDecl = 'html { writing-mode: vertical-rl !important; }';
  }

  // 上下留白：可调的「上下边距」撤档了（2026-11-05），回到写死的呼吸边——
  // 桌面 28/40、手机 8/14。手机收窄是因为宿主头栏、系统底栏已经各占一截，
  // 书页里再留 18/48 会叠成三笔（真机反馈：没全屏时上下空太多）。
  // 底部被底栏压住的那一块由 .bzs-rpages 单独让，这里不重复计算。
  //
  // 分页模式下每页的上下留白由分页器的 `padding: var(--_pad-top) ...
  // var(--_pad-bottom)` 决定（vendor 补丁）。变量必须定义在**书页文档里**：
  // 宿主元素上的 CSS 变量不会跨 iframe 继承。
  // 这里同时写 body 的 padding：滚动模式没有分页器，留白只能靠它。
  const mobile = isMobileEnv();
  const paged = prefs.flow !== 'scroll';
  /* 2026-11-12：分页模式下每页的顶部留白归零。章节名已经占掉一行，
     再叠 8/28 的页内留白，正文第一行离章节名就有二十几像素，看着发空。
     滚动模式仍然要留白，那里没有章节名那一行。 */
  const padTop = paged ? '0px' : mobile ? '8px' : '28px';
  const padBottom = mobile ? '14px' : '40px';

  /* 标题不再横跨两栏（2026-12-02）。
    字距在最后一个字后面也会留一份，居中时整体看着偏左半个字距，用等量的
    首行缩进抵回来，标题长一点短一点都还是正的。

    2026-11-27 手机反馈：`column-span: all` 让 h1 横跨分页器横向溢出的**所有列**
    （几十万像素宽），每一列顶部都被标题占掉 321px、正文只剩 186px——表现
    就是「上方一大片空白，一页只排几行」。手机竖屏分页器实际只有一栏
    （portrait 强制单栏），column-span 在这里没有好处，只有副作用。
    2026-12-02 桌面双栏同一问题：每一列顶部同样被标题占掉约 266px，章首页
    标题正好填住那块看着没事，从第二页起整页上方一大片空白。桌面也去掉，
    标题回到左栏内居中，翻页不再留白。`column-span` 在这里跨的是分页器
    横向溢出的所有列，不是「本页两栏」；要让双栏标题横跨又不留白，得改
    分页器逐页排版，不在本次范围内。 */

  /* 段间距：0 = 沿用原文（不注入规则）；正值只覆盖正文段落 p，
     标题/列表/表格保持书内原样式。em 随字号缩放。 */
  const paragraphGap = Number(prefs.paragraphSpacing) || 0;
  const paragraphDecl =
    paragraphGap > 0
      ? `p { margin-top: 0 !important; margin-bottom: ${paragraphGap}em !important; }`
      : '';

  /* 墨水屏：书页里也不许有动画与平滑滚动；选中反白，比半透明高亮清楚 */
  const einkDecl = eink
    ? `*, *::before, *::after { animation: none !important; transition: none !important; }
html { scroll-behavior: auto !important; }
::selection { background: ${theme.dark ? '#ffffff' : '#000000'} !important; color: ${theme.dark ? '#000000' : '#ffffff'} !important; }`
    : '';

  /* 朗读高亮（`speechHighlightCss`）必须跟正文样式一起注入书页文档：
   `::highlight()` 是伪元素，宿主 styles.css 管不到 iframe 里。
   注意别把中文注释写进下面这个模板字符串——那是字符串内容，
   `tests/no-hardcoded-zh` 会当成界面文案计入。 */
return `
html {
  /* 分页器每页的上下留白（columns 的 padding 读这两个变量） */
  --_pad-top: ${padTop};
  --_pad-bottom: ${padBottom};
}
html, body {
  background: ${theme.bgColor} !important;
  color: ${theme.textColor} !important;
  ${familyDecl}
  line-height: ${prefs.lineHeight} !important;
  font-size: ${prefs.fontSize}px !important;
  text-align: ${prefs.align} !important;
  letter-spacing: 0.015em !important;
  -webkit-font-smoothing: ${eink ? 'auto' : 'antialiased'};
}
${verticalDecl}
body {
  /* 顶栏底栏是悬浮毛玻璃条（原型①：工具悬浮在正文上），上下留白由正文
     自己让出来——竖排时这是块方向留白，同样成立。分页模式归零：章首页
     的留白交给分页器，两处都留会叠成两倍 */
  padding-top: ${paged ? '0px' : padTop} !important;
  padding-bottom: ${paged ? '0px' : padBottom} !important;
  padding-left: ${prefs.margin}px !important;
  padding-right: ${prefs.margin}px !important;
  box-sizing: border-box !important;
}
p, div, li, blockquote, dd, dt, td, th {
  line-height: inherit !important;
  color: ${theme.textColor} !important;
  text-align: inherit !important;
  ${familyDecl}
}
${paragraphDecl}
h1, h2, h3, h4, h5, h6 {
  line-height: 1.4 !important;
  color: ${theme.textColor} !important;
  ${familyDecl}
}
h1 {
  text-align: center !important;
  text-indent: 0.08em !important;
  font-size: 1.5em !important;
  font-weight: 500 !important;
  letter-spacing: 0.08em !important;
  margin-top: 1.4em !important;
  margin-bottom: 1.5em !important;
}
h1::after {
  content: "" !important;
  display: block !important;
  width: 34px !important;
  height: 1px !important;
  margin: 1.1em auto 0 !important;
  background: ${accent} !important;
  opacity: 0.7;
}
h2, h3 {
  text-align: center !important;
  font-weight: 500 !important;
  letter-spacing: 0.06em !important;
}
${imgFilter ? `img, svg, video { ${imgFilter} }` : ''}
${einkDecl}
a { color: inherit !important; text-decoration: underline !important; }
/* 书里写死的窄栏宽会让字号放大后只剩一行两个字 */
body > div, body > section { max-width: none !important; }
/* 标注覆盖层（overlayer.js 读这两个变量）：
   浅底用 multiply，像真马克笔压过纸；深底必须 normal，multiply 在暗色上等于没画 */
:root {
  /* 书页背景其实不是 body 画的：paginator 在装载时把 body 背景抓走、
     设成 none，再在 shadow 的 #background 里按列重铺（#replaceBackground）。
     它只认这个变量——不写它，深色主题下书页永远是打开时那张白纸。 */
  --theme-bg-color: ${theme.bgColor};
  --overlayer-highlight-opacity: ${theme.dark ? '0.34' : '0.42'};
  --overlayer-highlight-blend-mode: ${theme.dark ? 'normal' : 'multiply'};
}
${speechHighlightCss(accent)}
`;
}
