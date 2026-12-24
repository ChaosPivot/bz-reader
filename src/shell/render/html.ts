/* ============================================================
 * bz-reader · 渲染小工具
 * 全部是纯函数：输入数据，输出 HTML 字符串。不碰 DOM、不碰状态。
 * ============================================================ */

import { locale, t } from '../../i18n';

/** 转义：拼 HTML 必须过这一道，书名里出现 < 不能让页面塌。
 *  **全仓只此一份**（D8）：浮卡、工具条、想法输入条以前各抄了一份，
 *  改一处漏三处时，注入的落点就藏在漏掉的那一份里。 */
export function esc(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}


/** 铅笔：改名用的通用形状（分类行与「写」共用，不另画一份） */
const PENCIL_PATH = '<path d="M4 20l4.6-1.1L19 8.5 15.5 5 5.1 15.4z"/><path d="M14 6.5L17.5 10"/>';

/** 线描图标：16px、1.5 描边、圆头圆角，与原型同一套。
 *  `cls` 只给需要单独挑出来的那一枚（授权徽章的铜印要能被样式和测试定位）。 */
export function ico(name: string, cls = ''): string {
  const paths: Record<string, string> = {
    shelf: '<path d="M3 4h6v16H3zM11 4h4v16h-4zM17 5l3 15"/>',
    /* 书架页签那一组：书库 / 笔记 / 统计 / 设置，同一套线宽 */
    library: '<path d="M4 5.5h4.2V19H4zM9.9 5.5h4.2V19H9.9z"/><path d="M15.9 6.2l3.5 13.2"/>',
    note: '<path d="M6 3.5h8.5L18 7v13.5H6z"/><path d="M9 9h6M9 12.5h6M9 16h4"/>',
    chart: '<path d="M4 19.5V11M10 19.5V5M16 19.5v-6"/><path d="M2.5 21h19"/>',
    board: '<path d="M4 6h16M7 12h13M7 18h13"/><circle cx="4.6" cy="12" r=".6" fill="currentColor"/><circle cx="4.6" cy="18" r=".6" fill="currentColor"/>',
    pen: PENCIL_PATH,
    /* 铅笔的另一半：分类行「改名」用。与 pen 同形，因为两个动作都是「改字」，
       分两份路径迟早会画歪一枚。 */
    pencil: PENCIL_PATH,
    /* 垃圾桶：分类行「删除这一类」用。这里删的不是书，是分类名册里的一格，
       所以走描边、不上实心；颜色由调用点的 .danger 交给朱砂。 */
    trash:
      '<path d="M4 6.6h16"/><path d="M9.6 6.6V4.4h4.8v2.2"/><path d="M6.4 6.6l.9 13.4h9.4l.9-13.4"/><path d="M10.2 10.6v5.8M13.8 10.6v5.8"/>',
    bookmark: '<path d="M7 4h10v16l-5-3.6L7 20z"/>',
    ai: '<path d="M12 3.5l1.9 5.4 5.4 1.9-5.4 1.9L12 18.1l-1.9-5.4L4.7 10.8l5.4-1.9z"/>',
    /* 书架第四个页签「复习」：一张卡片 + 对勾。与书库/笔记/对话同一套
       1.5 描边 24 格，16px 下仍认得出是「该复习的卡」。 */
    review: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7.5 9h7M7.5 12.5h4"/><path d="M14 16.4l2 2 3.6-4"/>',
    read: '<path d="M3 5.5A1.5 1.5 0 014.5 4H9a3 3 0 013 3v12a2.5 2.5 0 00-2.5-2.5H3zM21 5.5A1.5 1.5 0 0019.5 4H15a3 3 0 00-3 3v12a2.5 2.5 0 012.5-2.5H21z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
    import: '<path d="M12 3v11M8 10l4 4 4-4M4 18v2h16v-2"/>',
    folder: '<path d="M3 6.5h6l1.6 2H21v10.5H3z"/>',
    /* 分类管理（2026-12-09）：分类条行首那颗圆钮用。文件夹 + 右下角一枚齿轮——
       只有文件夹像「分类」，只有齿轮像「设置」，两笔叠在一起才是「整理分类」。
       路径取自 lucide folder-cog：文件夹右边主动断开，齿轮才不用挖底色。 */
    foldercog:
      '<path d="M10.3 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.98a2 2 0 0 1 1.69.9l.66 1.2A2 2 0 0 0 12 6h8a2 2 0 0 1 2 2v3.3"/><path d="m14.305 19.53.923-.382"/><path d="m15.228 16.852-.923-.383"/><path d="m16.852 15.228-.383-.923"/><path d="m16.852 20.772-.383.924"/><path d="m19.148 15.228.383-.923"/><path d="m19.53 21.696-.382-.924"/><path d="m20.772 16.852.924-.383"/><path d="m20.772 19.148.924.383"/><circle cx="18" cy="18" r="3"/>',
    theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16"/>',
    /* 齿轮要真的是齿轮：原来那个是「圆 + 六根放射短线」，缩到 16px 就是太阳/亮度。
       换成八齿廓 + 中心圆，和这套 1.5 描边在 16px 下还能看出一圈齿。 */
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 114 2.1c-.9.7-1.6 1.2-1.6 2.4"/><circle cx="12" cy="17" r=".7" fill="currentColor"/>',
    /* 下面几枚是替掉字符图标的：★ ☆ ✦ ✓ ✕ 🔥 的粗细和基线全由字体决定，
       换一台机器就对不齐，是最典型的廉价信号。 */
    x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    /* 下拉指示：书架排序按钮用，替掉原生 select 的箭头 */
    chevron: '<path d="M6 9.5l6 6 6-6"/>',
    star:
      '<path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.8l5.9-.8z"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>',
    /* 圆形动作钮里的几枚（2026-11-08）：视图切换与多选都只有图标，
       没有地方写字。网格/列表/勾选列表是这三种动作最通用的形状。 */
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.6 6h.01M3.6 12h.01M3.6 18h.01"/>',
    /* 多选：三行勾选列表。原来那枚「方框里一个勾」更像「确定 / 全选」，
       用户看不懂是进多选模式。 */
    listchecks: '<path d="M13 5h8M13 12h8M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
    /* 书架三点菜单（2026-11-20）：与 Review 的更多菜单同形，手机上四颗图标
       全收进它。圆点走 fill，1.5 描边的空心圆在 18px 下会糊成一串小圈。 */
    more: '<circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none"/>',
    sparkle: '<path d="M12 3.5l1.9 5.4 5.4 1.9-5.4 1.9L12 18.1l-1.9-5.4L4.7 10.8l5.4-1.9z"/>',
    flame: '<path d="M12 22a6 6 0 006-6c0-4.2-3.2-6.2-4.2-9.2C11.8 8.4 11 10 11 10s-1-1.2-1.2-3C8.4 8.6 6 11 6 16a6 6 0 006 6z"/>',
    /* 关于条的三枚：视频教程 / 交流群 / 更新日志。播放三角是实心的——
       1.5 描边的小三角在 15px 下会糊成一个墨点。 */
    video:
      '<rect x="2.8" y="5" width="18.4" height="14" rx="3.2"/><path d="M10.3 9.4 15 12l-4.7 2.6z" fill="currentColor" stroke="none"/>',
    group:
      '<path d="M20.5 11.4a7.9 7.9 0 0 1-8.5 7.9 8.6 8.6 0 0 1-3.5-.8L4.6 20.4l1.5-4A7.7 7.7 0 0 1 4 11.4 7.9 7.9 0 0 1 12.2 3.5a7.9 7.9 0 0 1 8.3 7.9Z"/><path d="M9 11.5h.01M12.2 11.5h.01M15.4 11.5h.01"/>',
    history: '<path d="M3.4 12a8.6 8.6 0 1 0 2.9-6.4L3.4 8"/><path d="M3.2 3.4v4.9h4.9"/><path d="M12 7.4v5l3.1 2"/>',
    /* 支持作者（2026-11-10）：关于条与更新日志页脚共用。心形而不是咖啡杯 /
       礼物：头栏里书签（bookmark）已经在用「收藏」的含义，两枚不能撞形。 */
    heart:
      '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    /* 铜印（2026-11-10）：授权徽章用。双环 + 中心点——实心五角星在 16px 下
       会糊成一个墨点，围在它旁边的又是 11px 的字，所以这里只留最省细节的形状。 */
    seal:
      '<circle cx="12" cy="12" r="10.2"/><circle cx="12" cy="12" r="6.9" stroke-width="1.1" opacity=".6"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    /* 朗读三张引擎卡（2026-11-17）：云 / 机架 / 显示器。
       名字写错在这里不会报错，只会渲染出一个 16px 的空壳——真机上表现为
       卡片标题上方一块空白（tests/settings-render 盯着这条）。 */
    cloud: '<path d="M6.5 18a5.5 5.5 0 0 1 .6-11 7 7 0 0 1 13.2 2.2A4 4 0 0 1 19 18z"/>',
    server:
      '<rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><path d="M7 7.2h.01M7 16.7h.01"/>',
    monitor: '<rect x="2.5" y="4" width="19" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/>',
    /* 墨水屏：竖握的阅读器 + 三行正文。比 monitor 更贴「电子纸」，
       也比 read（摊开的书）更像一台设备。 */
    eink:
      '<rect x="5" y="2.8" width="14" height="18.4" rx="2"/><path d="M8.5 7h7M8.5 10.5h7M8.5 14h4.5"/>',
    /* bz home 组（2026-12-14）：房子轮廓 + 门洞。与「书架」「书」区分开，
       16px 下仍认得出是「首页 / 家」。 */
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M9.8 20v-5.6h4.4V20"/>',
  };
  const p = paths[name] || '';
  return `<svg${cls ? ` class="${cls}"` : ''} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}

/**
 * GitHub 实心徽记（24 viewBox，吃 currentColor）。
 *
 * 线描版在 15px 下认不出是 GitHub，所以这一枚走实心。关于条与更新日志
 * 弹窗共用一份——同一个标志在两处长成两个样子是最容易被看出来的廉价感。
 */
export function githubIcon(size = 15): string {
  return (
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="currentColor" aria-hidden="true">` +
    '<path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 ' +
    '0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 ' +
    '1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 ' +
    '0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 ' +
    '1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 ' +
    '0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297 ' +
    'c0-6.627-5.373-12-12-12"/></svg>'
  );
}

/**
 * Obsidian 原生图标（lucide 那一套）：24 viewBox、2 描边。
 *
 * 与 ico() 的区别只在描边与路径来源：侧栏页签要和宿主自己的标签栏并排，
 * 1.5 描边的自绘线在 18px 下比宿主图标细一档，一眼能看出是外来的。
 * 路径与 Obsidian 的 setIcon 同源（lucide-static）。
 */
export function icoNative(name: string, size = 18): string {
  const paths: Record<string, string> = {
    'book-open':
      '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
    bookmark:
      '<path d="M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"/>',
    highlighter:
      '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
    /* 引用页签：两枚引号（lucide quote） */
    quote:
      '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
    /* 引用行尾那颗：打开引用它的那篇笔记 */
    'external-link':
      '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    sparkles:
      '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
    'list-tree':
      '<path d="M8 5h13"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="M3 10a2 2 0 0 0 2 2h3"/><path d="M3 5v12a2 2 0 0 0 2 2h3"/>',
    /* 侧栏 A 版输入条的三颗命令：正文 / 截图 / 笔记，与右下发送。
       全部用 lucide-static 的原路径，和宿主自己的图标同描边（2px）。

       2026-11-16 换形：原来那三枚（文件 / 四角扫描框 / 线圈本）缩到 16px
       分不出是干什么的——「文件」和「笔记」几乎一样，「扫描框」更像 OCR。
       现在改成「三行文字 / 画框里的山 / 折角便签」，一眼对得上标签。 */
    'align-left': '<path d="M21 6H3"/><path d="M15 12H3"/><path d="M17 18H3"/>',
    image:
      '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    'sticky-note':
      '<path d="M5 3.5h14v10.5L13.5 20.5H5z"/><path d="M19 14h-5.5v6.5"/><path d="M8.6 8h6.8"/><path d="M8.6 11.6h4.6"/>',
    'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    /* 每条回答右下角的两颗（2026-11-17）：复制 / 重答。
       以前这里写的是下划线文字，两个块级按钮各自换行、竖着摞在右下角。 */
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    'rotate-ccw':
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    /* 生成中的发送键换成它：实心方块，一眼是「停」不是「发」 */
    stop: '<rect width="14" height="14" x="5" y="5" rx="2" fill="currentColor" stroke="none"/>',
  };
  const p = paths[name] || '';
  /* data-icon 只是标记：图形语义（正文 / 截图 / 笔记…）落在名字上，
     测试与排查都能直接查是哪一枚，不必去比一串路径。 */
  return `<svg class="bzs-ico-native" data-icon="${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}

/**
 * 章节序号：中文数字。
 *
 * 只在 zh / zh-TW 下转，其余语言直接给阿拉伯数字（D7）——以前不管界面语言
 * 一律输出「一二三」，英文界面里全书鸟瞰就成了「Chapter 一」，读起来像串码。
 * 只在 1..99 上有意义，再大也没有中文习惯写法，落回阿拉伯数字。
 */
export function cn(n: number): string {
  const l = locale();
  if (l !== 'zh' && l !== 'zh-TW') return String(n);
  const d = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  if (n <= 10) return d[n - 1] || String(n);
  if (n < 20) return '十' + (d[n - 11] || '');
  if (n < 100) {
    const t = Math.floor(n / 10);
    const r = n % 10;
    return d[t - 1] + '十' + (r ? d[r - 1] : '');
  }
  return String(n);
}

/** 小放大镜：输入井左侧那枚 */
export const MAG = '<svg width="13" height="13" viewBox="0 0 14 14" fill="none"><circle cx="6" cy="6" r="4.4" stroke="currentColor" stroke-width="1.2"/><path d="M9.4 9.4L12.6 12.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';

/**
 * 竖排题签封面 / 真实封面图，两种形态一处出。
 *
 * id 非空就在节点上留 data-cid：真封面是异步来的（要解 epub），
 * 由 shell/covers.ts 的 hydrateCovers 就地换图，不走重绘。
 */
export function coverHtml(
  r: {
    coverUrl: string | null;
    bg: string;
    fg: string;
    glyph: string;
    title: string;
    id?: string;
    base?: boolean;
    clip?: boolean;
    clipArticleCount?: number;
    clipSourceCount?: number;
  },
  cls = '',
): string {
  const cid = r.id ? ` data-cid="${esc(r.id)}" data-title="${esc(r.title)}"` : '';
  if (r.coverUrl) {
    return `<div class="bzs-cov ${cls}"${cid} style="background:${r.bg}"><img class="bzs-covimg" src="${esc(
      r.coverUrl,
    )}" alt="${esc(r.title)}" loading="lazy"></div>`;
  }
  /* 剪藏本：完整书名 + 「23 篇 · 3 源 · 实时更新」。
     以前只竖排两个字「剪藏」，和真 EPUB 并排像一张没做完的占位卡
     （真机两组都提了）。统计来自上次打开时记下的数，没打开过就只有书名。 */
  if (r.clip) {
    const bits: string[] = [];
    if (r.clipArticleCount) bits.push(t('clip.count.articles', { n: r.clipArticleCount }));
    if (r.clipSourceCount) bits.push(t('clip.count.sources', { n: r.clipSourceCount }));
    bits.push(t('clip.live'));
    return `<div class="bzs-cov is-clipcov ${cls}"${cid} style="background:${r.bg};color:${r.fg}"><span class="spine"></span><span class="ct">${esc(
      r.title,
    )}</span><span class="cl">${esc(bits.join(' · '))}</span></div>`;
  }
  return `<div class="bzs-cov${r.base ? ' is-basecov' : ''} ${cls}"${cid} style="background:${r.bg};color:${r.fg}"><span class="spine"></span><span class="ct">${esc(
    r.glyph,
  )}</span></div>`;
}

/** 进度条：0..100，同一个样式在书卡、继续阅读、列表里复用 */
export function barHtml(percent: number): string {
  const w = Math.max(0, Math.min(100, percent));
  return `<div class="bar"><i style="width:${w}%"></i></div>`;
}
