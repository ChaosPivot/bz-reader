/* ============================================================
 * bz-reader · 更新日志数据与判定（shell/changelog.ts）
 *
 * 一、数据是**内置**的（照 bz 插件的做法）：不下载、不联网、不读远端文件。
 *     好处是升级后离线也能弹；坏处是每发一版要手工在最前面插一条——
 *     忘了插的代价是「这一版不弹」，不会弹错版本，这是刻意选的失败方向。
 *     发版时 version 必须与 manifest.json 完全一致（pickReleaseFor 是全等
 *     匹配，不做就近匹配）。
 *
 * 二、什么时候弹（planChangelog 一张表说清）：
 *     · 升级过（记录比当前旧）          → 弹，等用户第一次进书库
 *     · 老库没有记录（功能上线之前）    → 当升级，弹一次
 *     · 真新装（data.json 本来就不存在）→ 只记账不弹：他没用过旧版，
 *       给他看一屏「修好了什么」是纯噪音（bz 也是这么定的）
 *     · 同一版已记过                    → 跳过，一个字节都不写
 *     · 降级 / 回滚                     → 记账不弹
 *
 * 三、文案口径：一条日志只讲**用户能感知的变化**。构建方式、依赖升级这类
 *     内部改动写成「包体更小 / 装得更快」，别把 commit message 抄进来。
 * ============================================================ */

/* 版本比较 / 归一化在 core/version（2026-11-22 搬过去）：试用码的判定在
   数据层也要用同一套口径。这里保留同名导出，现有调用点与测试不用改。 */
import { compareVersions, normalizeVersion } from '../core/version';

export { compareVersions, normalizeVersion };

/**
 * 一条日志的双语文本。
 *
 * **更新日志是全仓唯一只做两版的文案**（见 `i18n.changelogLang`）：每次发版
 * 手写，八种语言维护一轮就是八倍工作量。中文给简中与繁中共用，其余六种语言
 * 读英文——读日志的人本来就知道自己在看什么，这不是「假装看得懂」。
 */
export interface L10nText {
  zh: string;
  en: string;
}

/** 一条日志：domain 是左侧那枚域名小标签，text 是一句话 */
export interface ChangelogEntry {
  domain: L10nText;
  text: L10nText;
  /** 对应 GitHub issue；有值时正文尾部挂 #N 链接（来自在线配置） */
  issue?: number;
  /** 对应 QQ 频道帖子；有值时正文尾部挂「QQ 频道 ↗」链接（走 safeFeedbackUrl 白名单） */
  qq?: string;
}

/** 一个版本的日志块 */
export interface ChangelogRelease {
  version: string;
  /** YYYY-MM-DD；弹窗里格式化成 2026.11.04 */
  date?: string;
  added?: ChangelogEntry[];
  improved?: ChangelogEntry[];
  fixed?: ChangelogEntry[];
}

/**
 * 内置日志，**最新在前**。
 *
 * 发版流程里记得加一条（docs/note-v<版本>.md 与 GitHub Release 用同一批句子，
 * 别在这里另写一版）。条数多了从末尾裁掉最旧的——弹窗只回溯到第一个上架版本，
 * 再往前没有用户走过。
 *
 * 英文那半边**不是机翻**：它是给海外用户看的版本，句子按英文习惯重写，
 * 不是把中文逐字对过去（逐字对过去读起来像说明书）。
 */
export const CHANGELOG_RELEASES: readonly ChangelogRelease[] = [
  {
    version: '1.9.1',
    date: '2026-12-21',
    added: [
      {
        domain: { zh: '按书排版', en: 'Per-book layout' },
        text: {
          zh: '阅读页、PDF 与漫画的排版调整只记在当前这本书上，没调过的书照旧用设置页排版，还能一键恢复设置页排版。',
          en: 'Layout changes on the reading page, in PDF and in manga are saved for the current book only; books you have not touched keep using the settings-page layout, and a one-tap reset restores it.',
        },
        qq: 'https://pd.qq.com/s/644ublhhio',
      },
      {
        domain: { zh: 'PDF 点按翻页', en: 'PDF tap to turn' },
        text: {
          zh: '手机上点阅读区上下翻页，桌面上打开「点击翻页」后点左右两侧翻页。',
          en: 'Tap the top or bottom of the page to turn PDF pages on mobile, or the left and right halves on desktop when “Click to turn pages” is on.',
        },
        qq: 'https://pd.qq.com/s/fgxj69gdo7',
      },
      {
        domain: { zh: 'PDF 双指缩放', en: 'PDF pinch zoom' },
        text: {
          zh: '手机和平板上的 PDF 可以双指捏合放大缩小，缩放时停在原来的位置。',
          en: 'PDF pages can be pinch-zoomed on phones and tablets, keeping the spot you pinched in place.',
        },
      },
      {
        domain: { zh: '画框批注', en: 'Area notes' },
        text: {
          zh: '手机上也能在 PDF 与漫画里拖框批注，阅读页菜单点「画框批注」就能开始。',
          en: 'You can now drag a box to annotate in PDF and manga on mobile — pick “Area note” from the reading page menu to start.',
        },
      },
      {
        domain: { zh: '整页拖入', en: 'Drop anywhere' },
        text: {
          zh: '导入页任意位置拖入书籍文件就能导入，拖入时整页高亮提示。',
          en: 'Drop a book file anywhere on the import page to add it, with the whole page lighting up as you drag.',
        },
        qq: 'https://pd.qq.com/s/8k30oq8ret',
      },
    ],
    improved: [
      {
        domain: { zh: '漫画翻页', en: 'Manga page turns' },
        text: {
          zh: '漫画的点按翻页与 EPUB、TXT 用同一套分区和方向，长按看整页不误触。',
          en: 'Manga now uses the same tap zones and direction as EPUB and TXT, and long-press to peek does not turn the page.',
        },
      },
      {
        domain: { zh: '手机头栏', en: 'Mobile header' },
        text: {
          zh: '手机头栏前三颗图标的默认顺序统一为 目录 / 版式 / 搜索，漫画为 目录 / 版式 / 缩略图。',
          en: 'The first three header icons on mobile are now always Contents / Layout / Search, or Contents / Layout / Thumbnails in manga.',
        },
      },
      {
        domain: { zh: '看教程', en: 'Tutorial button' },
        text: {
          zh: 'bz、bz review、bz home 三组的「看教程」移到组头。',
          en: 'The tutorial button for the bz, bz review and bz home groups now sits in the group header.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: 'PDF 页码', en: 'PDF page counter' },
        text: {
          zh: '页数状态栏贴着悬浮导航上方显示，进入沉浸模式后自动隐藏。',
          en: 'The page counter now sits right above the floating nav, and hides itself in immersive mode.',
        },
      },
      {
        domain: { zh: 'PDF 翻页动画', en: 'PDF page animation' },
        text: {
          zh: 'PDF 的翻页动画跟随「翻页动画」开关，默认瞬时，墨水屏下强制关闭。',
          en: 'PDF page turns now follow the “Page animation” switch: instant by default and always off in E-Ink mode.',
        },
      },
      {
        domain: { zh: '书库顶部', en: 'Library top' },
        text: {
          zh: '手机上书库顶部不再多出一截空白。',
          en: 'The extra blank strip at the top of the library on mobile is gone.',
        },
        qq: 'https://pd.qq.com/s/9v791fg7if',
      },
      {
        domain: { zh: '插件状态', en: 'Plugin status' },
        text: {
          zh: '已卸载的配套插件不再被误报成「已安装 · 未启用」。',
          en: 'Uninstalled companion plugins are no longer reported as “installed but disabled”.',
        },
      },
      {
        domain: { zh: '选词卡', en: 'Selection card' },
        text: {
          zh: '灵动岛选词卡的副标题直接显示章节名，不再套成「第 第一章 章」。',
          en: 'The selection card subtitle now shows the chapter title directly instead of wrapping it in an extra “Chapter …”.',
        },
      },
      {
        domain: { zh: '今日目标', en: 'Today goal' },
        text: {
          zh: '灵动岛设置里重新显示「今日目标」开关。',
          en: 'The “Today goal” switch is back in the Dynamic Island settings.',
        },
      },
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-14',
    added: [
      {
        domain: { zh: 'bz home', en: 'bz home' },
        text: {
          zh: '设置页新增 bz home 组，装没装、开没开一眼看清，还能直接打开它的灵动岛设置。',
          en: 'The settings page now has a bz home group that shows at a glance whether it is missing, installed or enabled, and opens its Dynamic Island settings in one click.',
        },
      },
      {
        domain: { zh: '上岛卡片', en: 'Island cards' },
        text: {
          zh: '灵动岛卡片按十二个场景重做，封面、听书波形、读完、久读、今晚各有各的样子。',
          en: 'Island cards are rebuilt for twelve situations, so covers, audiobook waveforms and states like finished, long read and tonight each get their own look.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '朗读续听', en: 'Read-aloud resume' },
        text: {
          zh: '手动停止后再点朗读，接着上次那一句继续，不再从页首重念。',
          en: 'Pressing play after stopping the read-aloud now resumes at the last sentence instead of restarting at the top of the page.',
        },
        qq: 'https://pd.qq.com/s/dx1naess6b',
      },
      {
        domain: { zh: '数据目录', en: 'Data folder' },
        text: {
          zh: '导出、导入、知识库镜像与离线包统一跟随自定义数据目录，升级后旧目录自动并入。',
          en: 'Export, import, the knowledge mirror and offline packs now all follow your custom data folder, and the old folder is merged in on upgrade.',
        },
        qq: 'https://pd.qq.com/s/4rllbz4zdh',
      },
      {
        domain: { zh: '书摘卡', en: 'Clip card' },
        text: {
          zh: '卡上的「存笔记」改成「划线」，落一条划线、复用同位置的线，不再往导出目录写文件。',
          en: 'The clip card’s “Save note” is now “Highlight”: it draws one highlight, reuses an existing one in place, and no longer writes a file into the export folder.',
        },
        qq: 'https://pd.qq.com/s/1o5zty1nf1',
      },
      {
        domain: { zh: '阅读页图标', en: 'Reading page icons' },
        text: {
          zh: '图标的开关与排序都能保存，页缩略图、复制链接等六项不再被丢掉。',
          en: 'Icon toggles and their order on the reading page now save properly; page thumbnails, copy link and four more icons are no longer dropped.',
        },
        qq: 'https://pd.qq.com/s/2ctksqkmdz',
      },
      {
        domain: { zh: '已归档', en: 'Archived books' },
        text: {
          zh: '书架「已归档」筛选下全选可用，批量条可以恢复到书架。',
          en: 'Select all works under the Archived filter, and the bulk bar can move books back to the shelf.',
        },
        qq: 'https://pd.qq.com/s/amoitq03eu',
      },
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-10',
    added: [
      {
        domain: { zh: '墨水屏', en: 'E Ink mode' },
        text: {
          zh: '新增墨水屏模式（高级版），纯黑白、零动效、零阴影，插图自动转灰。',
          en: 'A new E-Ink mode (Pro) turns the reader pure black and white: no motion, no shadows, and images are converted to grayscale.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '多选工具条', en: 'Multi-select bar' },
        text: {
          zh: '书架多选收成一行底部悬浮胶囊，手机上不再换行、不压底部导航。',
          en: 'Multi-select on the shelf collapses into a single floating capsule, so actions stay on one line on mobile and no longer cover the bottom nav.',
        },
      },
      {
        domain: { zh: '确认弹窗', en: 'Confirmation dialogs' },
        text: {
          zh: '移出、删除、重置、清缓存等确认框统一版式，危险与可重建一眼分得清。',
          en: 'Removing, deleting, resetting and clearing caches now share one dialog layout, so destructive and rebuildable actions are easy to tell apart.',
        },
      },
      {
        domain: { zh: '想法标签', en: 'Idea tags' },
        text: {
          zh: '标签直接显示在想法正文里，不再另起一排；输入 # 候选贴着光标。',
          en: 'Tags now sit inside the idea text instead of a separate row, and typing # puts the suggestions right at the cursor.',
        },
      },
      {
        domain: { zh: '标签下拉', en: 'Tag picker' },
        text: {
          zh: '笔记页顶栏标签改成「# 标签 · N」下拉，限高内滚，不再横排铺满。',
          en: 'The tag row on the notes page is now a compact dropdown, capped in height with its own scroll, instead of a long line of chips.',
        },
      },
      {
        domain: { zh: '书卡菜单', en: 'Book menu' },
        text: {
          zh: '桌面右键书卡的菜单改为浮层，菜单项回到扁平行，去掉按钮投影。',
          en: 'Right-clicking a book on desktop opens the menu as a floating panel, with items back to flat rows and no button shadows.',
        },
      },
      {
        domain: { zh: '分类管理', en: 'Category manager' },
        text: {
          zh: '分类条行首的「分类」二字换成一枚圆钮，点开同一个管理分类弹层。',
          en: 'The category label at the start of the bar is now a round button that opens the same category manager.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '导出笔记', en: 'Exported notes' },
        text: {
          zh: '导出、书摘存笔记、AI 归档按书认领同一份，追加内容不再被整份覆盖。',
          en: 'Exporting, saving a clip and archiving an AI chat now resolve to one note per book, so appended content is no longer overwritten.',
        },
        qq: 'https://pd.qq.com/s/bitbrlvi3w',
      },
      {
        domain: { zh: '设置跳转', en: 'Settings jump' },
        text: {
          zh: '加入复习跳到设置页只滚设置页，书架不再被整屏推出视口。',
          en: 'Jumping to settings when adding a review now scrolls only the settings pane, leaving the shelf in place.',
        },
        qq: 'https://pd.qq.com/s/fdzzwa40ih',
      },
    ],
  },
  {
    version: '1.7.4',
    date: '2026-12-03',
    added: [
      {
        domain: { zh: '划词工具条', en: 'Selection toolbar' },
        text: {
          zh: '设置 → 外观新增「划词工具条」，按钮能自己排、自己收；桌面三态，手机两态，各存一份。',
          en: 'The new Selection toolbar under Appearance lets you reorder and hide buttons: three states on desktop, two on mobile, each saved separately.',
        },
        qq: 'https://pd.qq.com/s/d006eo7oqa',
      },
      {
        domain: { zh: '选中自动划线', en: 'Auto-highlight' },
        text: {
          zh: '桌面鼠标拖选、松手就落一条线，PDF 也能用；默认关，在标注里打开。',
          en: 'On desktop, releasing a text selection drops a highlight right away, PDFs included. Off by default; turn it on under Annotations.',
        },
        qq: 'https://pd.qq.com/s/26t1xe646v',
      },
      {
        domain: { zh: '知识库同步', en: 'Knowledge box sync' },
        text: {
          zh: '划线与想法自动写进 bz 知识库，全书问答也能带上知识库的笔记。',
          en: 'Highlights and ideas sync to the bz knowledge box, and whole-book Q&A can include your knowledge box notes.',
        },
      },
      {
        domain: { zh: '翻页动画', en: 'Page turn animation' },
        text: {
          zh: '版式里新增开关，关掉后点按与轻扫直接到页，按住拖动仍然跟手；默认关。',
          en: 'A new toggle under Layout: when off, taps and swipes snap straight to the page while dragging still follows your finger. Off by default.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '目录编号', en: 'TOC numbers' },
        text: {
          zh: '目录恢复原样显示「第X章」，与正文标题对得上。',
          en: 'The table of contents shows chapter numbers exactly as in the book again.',
        },
        qq: 'https://pd.qq.com/s/cbtai53o6y',
      },
      {
        domain: { zh: '手机 AI', en: 'Mobile AI menu' },
        text: {
          zh: '手机上点 AI，二级菜单贴着工具条弹出，不再是一整层居中遮罩。',
          en: 'On mobile, the AI submenu now opens right next to the toolbar instead of a centered overlay.',
        },
      },
      {
        domain: { zh: '悬停提示', en: 'Tooltips' },
        text: {
          zh: '图标模式的每颗工具条按钮都有悬停说明。',
          en: 'Every toolbar button in icon mode now has a hover tooltip.',
        },
      },
      {
        domain: { zh: '视频教程', en: 'Video tutorials' },
        text: {
          zh: '视频教程按界面语言分流：简体中文去 B 站，繁体中文去 YouTube 中文合集，其他语言去 YouTube 英文合集；每种语言都显示入口。',
          en: 'Video tutorials now follow the interface language: Simplified Chinese opens Bilibili, Traditional Chinese opens the YouTube Chinese playlist, and other languages open the YouTube English playlist. The entry is shown in every language.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: 'PDF 划线', en: 'PDF highlights' },
        text: {
          zh: '退出重进后高亮不再从划线起点铺到页脚，旧版存坏的数据也能自己归位。',
          en: 'Highlights no longer stretch from the start of a mark to the page footer after reopening, and data saved by older versions heals itself.',
        },
        qq: 'https://pd.qq.com/s/gajfavd4fw',
      },
    ],
  },
  {
    version: '1.7.3',
    date: '2026-11-29',
    added: [
      {
        domain: { zh: '搜索范围', en: 'Search scope' },
        text: {
          zh: '书架搜索可以只搜某个分类或指定几本书，选过的范围会记住。',
          en: 'Shelf search can be limited to one category or a few chosen books, and the chosen scope is remembered.',
        },
        qq: 'https://pd.qq.com/s/93fdwy8j2u',
      },
      {
        domain: { zh: '跳到百分比', en: 'Jump to percent' },
        text: {
          zh: '重排格式没有可靠页码，点状态栏页码或 ⋮ 菜单按百分比跳转。',
          en: 'Reflowable formats have no reliable page numbers, so tap the page number in the status bar or the ⋮ menu to jump by percentage.',
        },
        qq: 'https://pd.qq.com/s/1mu66sj5ls',
      },
      {
        domain: { zh: '读完确认', en: 'Finish confirmation' },
        text: {
          zh: '翻到末页再往后才弹结束界面，确认后才记读完，跳过不算。',
          en: 'Turning past the last page now opens the end screen; the finish time is only written after you confirm, and skipping does not count.',
        },
        qq: 'https://pd.qq.com/s/f7a9t1oivq',
      },
      {
        domain: { zh: '阅读记录', en: 'Reading history' },
        text: {
          zh: '书籍详情按轮次记下每次从哪天开始、哪天读完、读了多久。',
          en: 'Book details now list each readthrough — when it started, when it finished, and how long it took.',
        },
        qq: 'https://pd.qq.com/s/fwd013m8c8',
      },
    ],
    improved: [
      {
        domain: { zh: '扫描书', en: 'Scanned PDFs' },
        text: {
          zh: '扫描版 PDF 打开时不再爆内存、卡死，大书也能正常翻。',
          en: 'Scanned PDFs no longer run out of memory or freeze when opened; large books page normally.',
        },
      },
      {
        domain: { zh: '双页翻页', en: 'Spread paging' },
        text: {
          zh: '个别 PDF 双页并排翻页时左页不再突然变成白屏。',
          en: 'In some PDFs, turning pages in a two-page spread no longer makes the left page go blank.',
        },
      },
      {
        domain: { zh: '双页间距', en: 'Spread gap' },
        text: {
          zh: '个别 PDF 双页并排按每页内容贴合，混合页尺寸不再空出大半页。',
          en: 'In some PDFs, two-page spreads now fit each page’s content, so mixed page sizes no longer leave half the screen empty.',
        },
      },
      {
        domain: { zh: '页面居中', en: 'Page centring' },
        text: {
          zh: '个别 PDF 单页与双页缩放后按正文区域居中，不再偏一边。',
          en: 'In some PDFs, single pages and spreads are now centred on the text area after zooming instead of sitting off to one side.',
        },
      },
    ],
  },
  {
    version: '1.7.2',
    date: '2026-11-27',
    improved: [
      {
        domain: { zh: '手机留白', en: 'Mobile top gap' },
        text: {
          zh: '部分书打开时上方不再空出一大片，正文从顶部开始排。',
          en: 'Some books no longer open with a large gap at the top; text starts right at the top.',
        },
      },
    ],
  },
  {
    version: '1.7.1',
    date: '2026-11-26',
    added: [
      {
        domain: { zh: '编辑书籍信息', en: 'Edit book details' },
        text: {
          zh: '书名、作者和简介都能改，封面可上传替换，也能还原原版。',
          en: 'Title, author and description are editable; upload a new cover or restore the original anytime.',
        },
      },
      {
        domain: { zh: '划线排序', en: 'Highlight order' },
        text: {
          zh: '侧栏划线多了一档按原文排，默认仍按添加时间。',
          en: 'Highlights in the sidebar can now sort by book position, with addition time still the default.',
        },
        qq: 'https://pd.qq.com/s/Nfwv9yibo1',
      },
      {
        domain: { zh: '右键加书架', en: 'Right-click to shelve' },
        text: {
          zh: '文件浏览器里右键点书，直接加入或移出书架。',
          en: 'Right-click a file in the file explorer to add it to or remove it from the shelf.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '更新提示', en: 'Update notice' },
        text: {
          zh: '新版本提示改成书架顶部一条细条，补上市场、GitHub 和忽略三个出口。',
          en: 'Update notices are now a slim banner atop the shelf, with marketplace, GitHub and skip actions.',
        },
      },
      {
        domain: { zh: '导入折叠条', en: 'Import fold' },
        text: {
          zh: '导入页已加入的书收进底部折叠条，主列表默认只列没加的。',
          en: 'Books already on the shelf fold away at the bottom of the import page; the main list shows only new ones.',
        },
      },
      {
        domain: { zh: '归档书删除', en: 'Delete archived' },
        text: {
          zh: '已归档的书可以直接彻底删除，不再弹空的「移出书架」。',
          en: 'Archived books can be deleted outright instead of showing an empty “remove from shelf” prompt.',
        },
      },
      {
        domain: { zh: '设置门牌', en: 'Settings entry' },
        text: {
          zh: 'Obsidian 设置页加了 bz reader 入口，点一下进书架设置页。',
          en: 'The Obsidian settings page now has a bz reader entry that opens the shelf settings directly.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '书架空态', en: 'Empty shelf' },
        text: {
          zh: '空态不再吞掉筛选栏，「已归档」也回得去了。',
          en: 'An empty shelf no longer hides the filter bar, and “Archived” is reachable again.',
        },
        qq: 'https://pd.qq.com/s/N1etlo45j5',
      },

    ],
  },
  {
    version: '1.7.0',
    date: '2026-11-24',
    added: [
      {
        domain: { zh: '漫画模式', en: 'Manga' },
        text: {
          zh: 'CBZ 漫画单独开一屏，分格、右到左、双页合页、跨页拆半、条漫长图都能调。',
          en: 'CBZ manga gets its own view, with panel navigation, right-to-left, paired pages, spread splitting and webtoon strips.',
        },
      },
      {
        domain: { zh: '逐格导览', en: 'Panel guide' },
        text: {
          zh: '一页多格时逐格跳，白边自动裁掉，灰暗的扫描件能一键修复。',
          en: 'Step through panels one by one, trim white margins automatically, and fix washed-out scans with one tap.',
        },
      },
      {
        domain: { zh: '双链模板', en: 'Link templates' },
        text: {
          zh: '整本导出与复制划线各备四档，简洁、引文、详细、自定义都能改。',
          en: 'Whole-book export and highlight copying each get four presets — compact, quoted callout, detailed callout and your own.',
        },
        qq: 'https://pd.qq.com/s/Nb15xen1zz',
      },
      {
        domain: { zh: '更新提醒', en: 'Update notice' },
        text: {
          zh: '启动时在后台看有没有新版本，有就弹一次，也可以忽略这一版。',
          en: 'A new release is checked in the background at startup, shown once, and can be skipped.',
        },
      },
      {
        domain: { zh: '屏幕常亮模式', en: 'Stay awake' },
        text: {
          zh: '新增常亮模式，阅读时屏幕不锁，设置里可以开关。',
          en: 'A new stay-awake mode keeps the screen on while reading; you can toggle it in settings.',
        },
      },
      {
        domain: { zh: '图标说明', en: 'Tooltips' },
        text: {
          zh: '头栏图标悬停给出说明，不再把键位写进设置里。',
          en: 'Header icons now explain themselves on hover, without single-letter key hints.',
        },
        qq: 'https://pd.qq.com/s/Ny9zjevm',
      },
    ],
    improved: [
      {
        domain: { zh: 'AI 配置', en: 'AI setup' },
        text: {
          zh: 'AI 配置向基础版开放，自定义通道能带上网关要求的附加请求头。',
          en: 'AI settings are open on the free tier, and custom endpoints can carry extra request headers.',
        },
      },
      {
        domain: { zh: '权益下放', en: 'Free tier' },
        text: {
          zh: '导出、并排、剪藏、划词解释都进了基础版。',
          en: 'Export, side-by-side reading, clipping and selection explain are now part of the free tier.',
        },
      },
      {
        domain: { zh: '插件安装', en: 'Plugin setup' },
        text: {
          zh: '设置里给出 bz 与 bz review 的安装入口，一个去市场、一个去 GitHub，装完回来点启用。',
          en: 'Settings now has install entries for bz and bz review — one opens the marketplace, the other GitHub; enable it when you get back.',
        },
      },
      {
        domain: { zh: '字体档名', en: 'Font names' },
        text: {
          zh: '字体长名改叫「原生」「原书」，浮窗与设置页共用一张表。',
          en: 'Long font names became “Native” and “Book”, with one shared table for the popup and settings.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '书架分类', en: 'Shelves' },
        text: {
          zh: '分类只认手动指定的，不再被 EPUB 自带题材顶掉。',
          en: 'Shelves now follow only what you assign, instead of falling back to subjects embedded in the EPUB.',
        },
        qq: 'https://pd.qq.com/s/N2mh8aj9ll',
      },
      {
        domain: { zh: '高分屏留白', en: 'High-DPI padding' },
        text: {
          zh: '分页时上半屏那片留白没了，正文吃满高度。',
          en: 'The blank band on the top half of paged reading on high-DPI screens is gone.',
        },
        qq: 'https://pd.qq.com/s/N9dspltqs9',
      },
      {
        domain: { zh: 'AI 连接', en: 'AI connection' },
        text: {
          zh: '第三方服务商直连不通时改走 Obsidian 代发，能连上了。',
          en: 'When a third-party provider cannot be reached directly, requests now go through Obsidian instead.',
        },
        qq: 'https://pd.qq.com/s/Ngur4srpmj',
      },
      {
        domain: { zh: '外语界面', en: 'Non-Chinese UI' },
        text: {
          zh: '非简体中文不再显示 QQ 频道出处与更新日志里的群图标。',
          en: 'Non-Chinese interfaces no longer show the QQ channel source links or the group icon in the changelog.',
        },
      },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-11-21',
    added: [
      {
        domain: { zh: 'AI 服务商', en: 'AI providers' },
        text: {
          zh: '内置 18 家 AI 服务商，挑一家填上密钥就能用，也能自己填地址和协议。',
          en: '18 AI providers built in: pick one, add your key, done; or point it at your own address and protocol.',
        },
        qq: 'https://pd.qq.com/s/Na2zwqz6c1',
      },
      {
        domain: { zh: '复习页签', en: 'Review tab' },
        text: {
          zh: '装了 bz Review 后，书架多一个「复习」，挑内容、制卡、复习都在一起。',
          en: 'With bz Review installed, the shelf gains a Review tab where picking, card-making and reviewing all live together.',
        },
      },
      {
        domain: { zh: '统计回顾', en: 'Stats' },
        text: {
          zh: '统计页重做成六块——概览、时间、书、笔记、成就、数据。',
          en: 'The stats page was rebuilt into six blocks: overview, time, books, notes, achievements and data.',
        },
      },
      {
        domain: { zh: '字数与速度', en: 'Words & speed' },
        text: {
          zh: '算出读过多少字、读得多快，还能按近 7 天、30 天、一年分开看。',
          en: 'See how many words you have read and how fast, with ranges for the last 7 days, 30 days or a year.',
        },
      },
      {
        domain: { zh: '成就徽章', en: 'Achievements' },
        text: {
          zh: '连续阅读、读完多少本、深夜读书……攒满 18 枚徽章。',
          en: 'Reading streaks, books finished, late-night sessions… 18 badges to collect.',
        },
      },
      {
        domain: { zh: '全书鸟瞰', en: 'Book overview' },
        text: {
          zh: '下放到基础版，免费用户也能用。',
          en: 'Now part of the base tier, so free users get it too.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '换版本不串线', en: 'Book versions' },
        text: {
          zh: '同一本书换了新版本，旧进度自动归档，书架「已归档」里随时能找回来，新版本从头开始读。',
          en: 'When a book is replaced by a new version, the old progress is archived and can be found again under Archived on the shelf, while the new one starts fresh.',
        },
        qq: 'https://pd.qq.com/s/N63q5vnx8b',
      },
      {
        domain: { zh: '手机书架', en: 'Mobile shelf' },
        text: {
          zh: '四颗图标收进三点菜单，窄屏头栏不再挤成两行。',
          en: 'Four icons moved into an overflow menu, so the narrow header no longer wraps to two rows.',
        },
      },
      {
        domain: { zh: 'AI 提示', en: 'AI setup' },
        text: {
          zh: '没配置 AI 时不再只弹一句提示，给一个能直接跳到设置页的窗口。',
          en: 'When AI is not configured, a dialog now offers a direct jump to settings instead of a one-line notice.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '手机侧栏', en: 'Sidebar' },
        text: {
          zh: '从侧栏跳转后自动收起，不再挡着正文。',
          en: 'The sidebar now collapses after jumping, instead of covering the page.',
        },
        qq: 'https://pd.qq.com/s/N881m4ojyd',
      },
      {
        domain: { zh: '取消与朗读', en: 'Cancel & read-aloud' },
        text: {
          zh: 'AI 问答中途取消立刻停住；听书切句时旧回调不再盖住新句子。',
          en: 'Cancelling an AI answer stops it at once, and stale callbacks no longer overwrite the new sentence while listening.',
        },
      },
    ],
  },
  {
    version: '1.5.3',
    date: '2026-11-18',
    added: [
      {
        domain: { zh: '多分类', en: 'Multiple shelves' },
        text: {
          zh: '一本书可以同时归进好几个分类，菜单里点一下加进去、再点一下移出来。',
          en: 'A book can sit in several shelves at once: click a shelf to add it, click again to remove it.',
        },
        qq: 'https://pd.qq.com/s/N6x7xw49wb',
      },
      {
        domain: { zh: '点图放大', en: 'Image zoom' },
        text: {
          zh: '书里的图片点一下就放大看，能缩放、拖动、复制和保存，设置里默认关。',
          en: 'Tap an image in a book to open it enlarged, with zoom, pan, copy and save; off by default in settings.',
        },
        qq: 'https://pd.qq.com/s/Nh4jwljprw',
      },
      {
        domain: { zh: '导出书摘', en: 'Export' },
        text: {
          zh: '导出的书摘末尾多了一节「阅读记录」，把阅读时长和每次会话一起带走。',
          en: 'Exports now end with a reading record, carrying reading time and every session along.',
        },
        qq: 'https://pd.qq.com/s/N1q1ho0cah',
      },
      {
        domain: { zh: '导出书摘', en: 'Export' },
        text: {
          zh: '每条划线下面写上了它是什么时候划的。',
          en: 'Each highlight in the export now shows when it was made.',
        },
        qq: 'https://pd.qq.com/s/Na9tej9j6e',
      },
      {
        domain: { zh: '彻底删除', en: 'Delete permanently' },
        text: {
          zh: '移出书架时可以选择「彻底删除」，连记录和阅读数据一起清掉，源文件不动。',
          en: 'Removing a book now offers Delete permanently, clearing its records and reading data while source files stay.',
        },
        qq: 'https://pd.qq.com/s/Na3wjeh5qo',
      },
      {
        domain: { zh: '阅读统计', en: 'Reading stats' },
        text: {
          zh: '阅读会话开始记录中断次数。',
          en: 'Reading sessions now count how many times you were interrupted.',
        },
        qq: 'https://pd.qq.com/s/N2ck4oj9ns',
      },
      {
        domain: { zh: '字体', en: 'Fonts' },
        text: {
          zh: '字体多了一档「跟随 Obsidian」，跟宿主主题走。',
          en: 'Font settings gained a Follow Obsidian option that follows the host theme.',
        },
        qq: 'https://pd.qq.com/s/Neuwcw2kkt',
      },
      {
        domain: { zh: '更新日志', en: 'Changelog' },
        text: {
          zh: '更新日志弹窗重做，正文可在「更新 / 路线图 / 反馈」之间切换。',
          en: 'The changelog popup was rebuilt, and its body switches between release notes, roadmap and feedback.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '加入复习', en: 'Send to Review' },
        text: {
          zh: '推给 Review 的划线卡带上跳回书里的链接。',
          en: 'Highlights sent to Review now link back to the book.',
        },
      },
    ],
  },
  {
    version: '1.5.2',
    date: '2026-11-17',
    improved: [
      {
        domain: { zh: '设置页', en: 'Settings' },
        text: {
          zh: '长分组切出小标题（文字 / 页面 / 阅读 / 导出与链接 / 目录 / 排查），图标改双列排、引擎卡补上图标，一屏之内更好找。',
          en: 'Long sections are split into subheadings (Text / Page / Reading / Export & links / Folders / Troubleshooting), icons laid out two per row and engine cards given icons, so everything is easier to find at a glance.',
        },
      },
      {
        domain: { zh: '按意思搜', en: 'Search by meaning' },
        text: {
          zh: '搜之前先用 AI 把你那句口语压成检索词，去掉「哪本书」「讲过」这类问句壳，向量更准；字面通道仍用原话，书名、年份、引文不丢。AI 没配好或临时失败就按原话搜，不影响正常使用。',
          en: 'Before searching, AI compresses your spoken question into tight keywords, stripping filler like “which book” or “talked about” for a more accurate vector. The literal channel still uses your original words, so titles, years and quotes survive. If AI is unset or briefly fails, it searches your raw query as before.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '补全信息', en: 'Book info' },
        text: {
          zh: '只识别到语言时如实说「简介和分类这次没补上」，不再弹「已补上简介与分类」却一个字没变。',
          en: 'When only the language is detected, it now honestly says “description and categories weren’t filled in this time” instead of claiming both were added with nothing changed.',
        },
      },
    ],
  },
  {
    version: '1.5.1',
    date: '2026-11-17',
    added: [
      {
        domain: { zh: '扫描页识别', en: 'Scanned-page OCR' },
        text: {
          zh: 'PDF 扫描页也能认字了。头栏「识别」可选本页、接下来 20 页或整本；认出来的文字直接进文字层，能划词、能搜索、能朗读，也能交给 AI。按页计费，认过的页会跳过。',
          en: 'Scanned PDF pages can be read now. “Recognize” in the header covers this page, the next 20, or the whole book; the text lands in the text layer, so it can be selected, searched, read aloud and handed to AI. Billed per page, pages already done are skipped.',
        },
      },
      {
        domain: { zh: '识别通道', en: 'Recognition channels' },
        text: {
          zh: '可以用 DeepSeek 看图，也可以填自己跑的服务（OpenAI 兼容、Umi-OCR、PaddleOCR）。设置里有「连接测试」，发一张小图就能确认地址与密钥对不对。',
          en: 'Use DeepSeek vision, or point it at a service you run yourself (OpenAI-compatible, Umi-OCR, PaddleOCR). A connection test in settings sends one small image and tells you whether the URL and key work.',
        },
      },
      {
        domain: { zh: '划词 AI', en: 'Ask about a selection' },
        text: {
          zh: '划一段文字弹出五项菜单：解释、翻译、总结、追问，或者丢进全书问答继续问。浮框锚在原文旁边，可以拖动、可以定住不关。',
          en: 'Select a passage and a five-item menu appears — explain, translate, summarize, follow up, or send it on to whole-book Q&A. The box anchors beside the text and can be dragged or pinned open.',
        },
      },
      {
        domain: { zh: '对话页', en: 'Chats' },
        text: {
          zh: '书架多了「对话」页，AI 问答按书或按时间翻，能搜、能归档，也能一键导出到阅读笔记。',
          en: 'The shelf gains a Chats page: AI conversations grouped by book or by time, searchable, archivable, and exportable to your reading notes in one click.',
        },
      },
      {
        domain: { zh: '连接笔记', en: 'Link notes' },
        text: {
          zh: '侧栏问答可以带上笔记一起问，按目录分组、支持多选，也能全库搜。',
          en: 'Sidebar questions can carry notes with them: grouped by folder, multi-select, and searchable across the whole vault.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '搜索', en: 'Search' },
        text: {
          zh: '书架搜索页与弹窗重做，书名、章节、划线、正文分开列；字面与按意思两种搜法各归各位，扫到哪本、找到几处都写在脸上。',
          en: 'The shelf search page and popup are rebuilt: titles, chapters, highlights and text are listed separately, exact and by-meaning searches each have their place, and the row shows which book is being scanned and how many hits so far.',
        },
      },
      {
        domain: { zh: '朗读', en: 'Read aloud' },
        text: {
          zh: '浮条补上进度与「继续听」浮窗；点一下就开始，不用再点第二次。',
          en: 'The bar now shows progress and offers a “keep listening” card; one click starts playback instead of two.',
        },
      },
      {
        domain: { zh: '划词工具条', en: 'Selection toolbar' },
        text: {
          zh: '点一下展开，再点收合，不挡正文。',
          en: 'It expands on click and folds away on the next click, so it no longer covers the text.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: 'PDF 识别', en: 'PDF OCR' },
        text: {
          zh: '识别出来的文字按页框尺寸摆放，放大缩小后划线与文字不再错位。',
          en: 'Recognized text is placed by the page frame, so highlights no longer drift from the words when you zoom.',
        },
      },
      {
        domain: { zh: '朗读', en: 'Read aloud' },
        text: {
          zh: '没有可念文字时，朗读条不会留在屏幕上收不掉。',
          en: 'The read-aloud bar no longer stays on screen when there is nothing to read.',
        },
      },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-11-14',
    added: [
      {
        domain: { zh: '朗读', en: 'Read aloud' },
        text: {
          zh: 'EPUB、TXT 与 PDF 都能念。整章一段脚本，念到屏幕外自动翻页；起播是这一页的第一个字，高亮跟着文字走，翻页、缩放、双栏与深色模式都不跑偏。',
          en: 'EPUB, TXT and PDF all read aloud. One script per chapter turns the page when the voice reaches the edge; playback starts at the first word on screen, and the highlight rides the text through page turns, zoom, two-column and dark mode.',
        },
      },
      {
        domain: { zh: '朗读方式', en: 'Engines' },
        text: {
          zh: '系统语音、DeepSeek 在线语音、或自己电脑上跑的 OpenAI 兼容服务（如 CosyVoice）三选一；在线也能填别家的兼容接口。',
          en: 'Three ways to speak: the system voice, DeepSeek online, or an OpenAI-compatible service on your own machine such as CosyVoice. Online also accepts other compatible endpoints.',
        },
      },
      {
        domain: { zh: '离线听书', en: 'Offline audio' },
        text: {
          zh: '预生成时把每章拼成一个 mp3，连同逐句时间轴存进库里的 bz-reader/offline。拷到手机或别的库，不连网也能听，高亮照常。',
          en: 'While pre-building, each chapter becomes one mp3 with a per-sentence timeline under bz-reader/offline in your vault. Copy it to a phone or another vault: it plays without a network, highlighting included.',
        },
      },
      {
        domain: { zh: '书库多选', en: 'Multi-select' },
        text: {
          zh: '书库可以多选，批量归入分类或移出书架；移出只是从书架拿走，进度、划线、书签与想法都留着。',
          en: 'The shelf selects several books at once and moves them into a category or off the shelf in one go; removing only takes the book off the shelf — progress, highlights, bookmarks and notes stay.',
        },
      },
    ],
    /* 本版说明按作者定稿只留「新增」四条，这里不写优化段 */
    improved: [],
  },
  {
    version: '1.3.1',
    date: '2026-11-14',
    added: [
      {
        domain: { zh: '汇总范围', en: 'Summary scope' },
        text: {
          zh: '设置里给剪藏成书加了三选一：全部 / 未读 / 今日+未读，默认未读——每天翻开的都是还没读的部分。',
          en: 'Clipbook gets a three-way scope in settings — everything, unread, or today plus unread. Unread is the default, so the volume opens on what you have not read yet.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '看视频', en: 'Watch' },
        text: {
          zh: '功能对照里 AI 知识盒与剪藏成书两行带「看视频」，点开就是对应的教程。',
          en: 'The plan table links straight to the tutorial for the AI knowledge box and the clipbook.',
        },
      },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-11-13',
    added: [
      {
        domain: { zh: '剪藏成书', en: 'Clipbook book' },
        text: {
          zh: '书架里多一本活书，内容直接读 bz 剪藏本，按订阅分卷；进章自动标已读，每章读了几分钟也记在里面。',
          en: 'A live volume on your shelf that reads your bz clipbook directly, grouped by subscription — chapters are marked read as you enter them, and time per chapter is kept.',
        },
      },
      {
        domain: { zh: '生成摘要', en: 'Summaries' },
        text: {
          zh: '读订阅文章时，头栏可以按篇生成 AI 摘要，写在标题下方；剪藏本更新后按文章迁回原来的位置。',
          en: 'In a subscription article, the header can generate an AI summary per piece and place it under the title; after the clipbook changes, your place moves back by article.',
        },
      },
      {
        domain: { zh: 'bz 组', en: 'bz group' },
        text: {
          zh: '设置页把剪藏本和 AI 知识盒归到「bz」组，检测到 bz 才出现开关，两项各有自己的教程。',
          en: 'Settings now gathers the clipbook and the AI knowledge box into a “bz” group: the switches only appear when bz is detected, and each item has its own tutorial.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '宽屏', en: 'Wide screens' },
        text: {
          zh: '每栏宽度跟着阅读区走，宽屏下不再两侧一片空白。',
          en: 'Column widths follow the reading area, so wide screens no longer leave blank bands on both sides.',
        },
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-11-12',
    added: [
      {
        domain: { zh: '页码', en: 'Page numbers' },
        text: {
          zh: '阅读页右下角可以显示页码，关掉、只数本章、还是全书累计，自己挑。',
          en: 'Page numbers in the corner of the reading view — off, per chapter, or counted across the whole book.',
        },
      },
      {
        domain: { zh: '章节名', en: 'Chapter name' },
        text: {
          zh: '沉浸模式左上角显示当前章节，也可以单独关掉。',
          en: 'Immersive mode shows the current chapter in the top corner, and you can switch it off.',
        },
      },
      {
        domain: { zh: '点击翻页', en: 'Click to turn' },
        text: {
          zh: '桌面端点正文左右两侧就能翻页，默认关，触屏笔记本可以打开。',
          en: 'On desktop, clicking either side of the text turns the page. Off by default; handy on a touchscreen laptop.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: 'PDF 缩放', en: 'PDF zoom' },
        text: {
          zh: '排版面板补上放大缩小，以及适合宽度、适合页面、实际大小。',
          en: 'The PDF layout panel now has zoom in and out, plus fit width, fit page and actual size.',
        },
      },
      {
        domain: { zh: 'PDF 面板', en: 'PDF panel' },
        text: {
          zh: '排版面板贴着按钮弹出，底栏改成卡片。',
          en: 'The layout panel opens against its button, and the bottom bar is now a card.',
        },
      },
    ],
  },
  {
    version: '1.1.1',
    date: '2026-11-11',
    improved: [
      {
        domain: { zh: '手机设置', en: 'Phone settings' },
        text: {
          zh: '分栏、朗读、快捷键收起来，头栏和菜单也不再出现这几项。',
          en: 'Columns, read-aloud and hotkeys are gone on phones — and so are those entries in the header and menu.',
        },
      },
      {
        domain: { zh: '设置页', en: 'Settings' },
        text: {
          zh: '两列重新分档，朗读挪到 AI 上方，图标表每行补上同款图标。',
          en: 'The two columns are rebalanced, read-aloud sits above AI, and each icon row now shows its icon.',
        },
      },
      {
        domain: { zh: '默认版式', en: 'Default layout' },
        text: {
          zh: '新装默认 26px 字号、1.7 行距、8px 边距，手机上一屏读一段。',
          en: 'Fresh installs start at 26px type, 1.7 line height and 8px margins — one comfortable paragraph per screen on a phone.',
        },
      },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-11-11',
    added: [
      {
        domain: { zh: '按意思搜', en: 'Search by meaning' },
        text: {
          zh: '书架和书里都能按意思找，不用先想到原话。',
          en: 'Search by meaning, in this book or across the shelf — the exact wording is not needed.',
        },
      },
      {
        domain: { zh: '本章导读', en: 'Chapter guide' },
        text: {
          zh: '读的时候点一下，先看这一章该带着什么读。',
          en: 'One tap while reading shows what this chapter is worth carrying into it.',
        },
      },
      {
        domain: { zh: '问这摞书', en: 'Ask these books' },
        text: {
          zh: '勾几本一起问，答案标明出自哪一本。',
          en: 'Tick a few books and ask them together; every answer says which book it came from.',
        },
      },
      {
        domain: { zh: '主题书单', en: 'Reading list' },
        text: {
          zh: '给一个主题，找出相关的书并排成一条阅读路线。',
          en: 'Give a topic and the matching books come back as one reading route.',
        },
      },
      {
        domain: { zh: 'AI 追问', en: 'AI follow-up' },
        text: {
          zh: '对着一段话接着问，答案能存进想法。',
          en: 'Keep asking about the passage you selected, and keep any answer as a note.',
        },
      },
      {
        domain: { zh: '对话存档', en: 'Archive a chat' },
        text: {
          zh: '侧栏聊完，整段存成一篇笔记。',
          en: 'Save a whole sidebar conversation as one note.',
        },
      },
      {
        domain: { zh: '补全信息', en: 'Fill in details' },
        text: {
          zh: '书卡菜单一下补齐简介与分类。',
          en: 'One menu item fills a book’s missing description and categories.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: 'PDF 翻页', en: 'PDF paging' },
        text: {
          zh: '翻页方式与单双页归 PDF 自己管，打开就是连续滚动。',
          en: 'Paging and spread are PDF settings of their own now, and a PDF opens in continuous scroll.',
        },
      },
      {
        domain: { zh: '设置页', en: 'Settings' },
        text: {
          zh: '阅读页图标挪到页尾，紧挨快捷键。',
          en: 'The reader icon list moved to the end of the page, right above the hotkeys.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: 'PDF 双指', en: 'PDF two-finger tap' },
        text: {
          zh: '两指轻按真的切得动沉浸，划词后的点击不再误跳页。',
          en: 'A two-finger tap really toggles immersive mode, and a tap after selecting text no longer jumps the page.',
        },
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-10',
    added: [
      {
        domain: { zh: 'PDF 阅读', en: 'PDF reading' },
        text: {
          zh: '支持 PDF 阅读。',
          en: 'PDFs open in the reader.',
        },
      },
      {
        domain: { zh: 'PDF 排版', en: 'PDF layout' },
        text: {
          zh: '缩放、旋转、单双页、缩略图与跳页，每本书记住自己的设置。',
          en: 'Zoom, rotate, one- and two-page views, thumbnails, and page jumps; each book remembers its own settings.',
        },
      },
      {
        domain: { zh: 'PDF 双链', en: 'PDF links' },
        text: {
          zh: '页码、视图、嵌入与批注四种链接都能复制，兼容 PDF++ 与原生写法。',
          en: 'Copy page, view, embed, and annotation links, compatible with both PDF++ and the native format.',
        },
      },
      {
        domain: { zh: 'PDF 反链', en: 'PDF backlinks' },
        text: {
          zh: '看本页被哪些笔记引用，文件自带的批注也能标出来。',
          en: 'See which notes cite the current page, and spot the annotations the file already carries.',
        },
      },
      {
        domain: { zh: 'PDF 页图', en: 'Page image' },
        text: {
          zh: '当前页存成图片，扫描件也能留一张。',
          en: 'Save the current page as an image — scans included.',
        },
      },
      {
        domain: { zh: '回到上一处', en: 'Back to previous spot' },
        text: {
          zh: '点目录或链接跳走之后，一键回原来的位置，EPUB 同样可用。',
          en: 'Jump to a chapter or a link and come straight back; EPUB gets the same button.',
        },
      },
      {
        domain: { zh: '引用页签', en: 'Citations tab' },
        text: {
          zh: '笔记里指向本书具体位置的链接按书聚在一起，点一条回到原文那一句。',
          en: 'Links in your notes that point to a specific place in the book gather here; click one to return to that sentence.',
        },
      },
      {
        domain: { zh: '导出这本书', en: 'Export this book' },
        text: {
          zh: '书卡右键直接导出整本摘录，每条摘录本身就是能点回原文的双链。',
          en: 'Export a whole book from its context menu; every excerpt is itself a link back to the original line.',
        },
      },
      {
        domain: { zh: '划线颜色', en: 'Highlight colour' },
        text: {
          zh: '设置页里选默认笔色，和划词条上的色点用的是同一份。',
          en: 'Pick the default pen colour in settings; the dots on the selection bar share the same value.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '全库搜索', en: 'Library search' },
        text: {
          zh: '每本先列 50 条并注明已显示多少，打不开的书单独列一行。',
          en: 'Each book lists 50 hits first and says how many are left; books that fail to open get a line of their own.',
        },
      },
      {
        domain: { zh: '划词工具条', en: 'Selection bar' },
        text: {
          zh: '图标模式松开一档间距，双链、存为名词、存为段落点完就落线，笔色记住上次选择。',
          en: 'Icon mode has room to breathe; wikilink, save-as-term, and save-as-passage drop the mark right away, and the pen colour is remembered.',
        },
      },
      {
        domain: { zh: '支持弹窗', en: 'Support dialog' },
        text: {
          zh: '跟随设置页的强调色，手机端贴底并避开安全距。',
          en: 'Follows the accent colour from settings and sits above the safe area on phones.',
        },
      },
      {
        domain: { zh: '书摘图片', en: 'Quote card images' },
        text: {
          zh: '基础版也能把划线复制成图片。',
          en: 'The free tier can copy highlights as images too.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '长想法', en: 'Long notes' },
        text: {
          zh: '再长也不会把侧栏顶出一条横向滚动条。',
          en: 'A long note no longer pushes a horizontal scrollbar into the sidebar.',
        },
      },
      {
        domain: { zh: 'PDF 双指', en: 'PDF gestures' },
        text: {
          zh: '手机上两指轻按正文能进入或退出沉浸模式。',
          en: 'A two-finger tap in a PDF toggles immersive mode on mobile.',
        },
      },
    ],
  },
  {
    version: '0.4.1',
    date: '2026-11-09',
    improved: [
      {
        domain: { zh: '高级版对照表', en: 'Upgrade table' },
        text: {
          zh: '按阅读与书架、格式与导出、统计与检索、AI、进阶分成五段，勾选列统一居中，段题前不再有竖条。',
          en: 'Grouped into five sections — reading, formats, stats, AI and advanced — with the check column centred and no rule before each heading.',
        },
      },
      {
        domain: { zh: '目录页签', en: 'Contents tab' },
        text: {
          zh: '去掉名字后面的计数。',
          en: 'The count after each name is gone.',
        },
      },
      {
        domain: { zh: '书签与划线', en: 'Bookmarks and highlights' },
        text: {
          zh: '侧栏里改用实心铜点，和正文的强调色对上。',
          en: 'Solid copper dots in the sidebar, matching the accent used in the book.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '长想法', en: 'Long notes' },
        text: {
          zh: '再长也不会把侧栏顶出一条横向滚动条。',
          en: 'A long note no longer pushes a horizontal scrollbar into the sidebar.',
        },
      },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-11-09',
    added: [
      {
        domain: { zh: '分类管理', en: 'Shelf categories' },
        text: {
          zh: '书架分类可以新建、改名、排序、删除。',
          en: 'Create, rename, reorder and delete shelf categories.',
        },
      },
      {
        domain: { zh: '归入分类', en: 'Assign a category' },
        text: {
          zh: '书卡菜单里直接挑一个分类，名字后面跟着本数。',
          en: 'Pick a category straight from the book menu; each one shows how many books it holds.',
        },
      },
      {
        domain: { zh: '统计页', en: 'Reading stats' },
        text: {
          zh: '时长、趋势、节律、目标与打卡、书籍明细、口径对照。',
          en: 'Time, trends, rhythm, goals and check-ins, per-book detail, and time-source comparison.',
        },
      },
      {
        domain: { zh: '书名开目录', en: 'Title opens contents' },
        text: {
          zh: '点头栏书名直接打开左侧目录。',
          en: 'Clicking the book title in the header opens the contents sidebar.',
        },
      },
      {
        domain: { zh: '划词条', en: 'Selection bar' },
        text: {
          zh: '新增图标模式。',
          en: 'A new icon mode for the selection bar.',
        },
      },
      {
        domain: { zh: '调试日志', en: 'Debug log' },
        text: {
          zh: '设置里可开启。',
          en: 'A switch in settings turns it on.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '分类条', en: 'Category bar' },
        text: {
          zh: '换成圆形筛选的语汇，顺序按自己排的来，书自带的分类接在后面。',
          en: 'Round filter chips, your own order, and categories that came with the book follow after.',
        },
      },
      {
        domain: { zh: '想法气泡', en: 'Note bubble' },
        text: {
          zh: '划线旁的想法带「想」字印，长想法限高可滚，点开看全文。',
          en: 'Notes on a highlight get a small seal; long ones scroll and open in full.',
        },
      },
      {
        domain: { zh: '知识盒链接', en: 'Knowledge box links' },
        text: {
          zh: '存过名词或段落的划线多一枚可点的链接。',
          en: 'Highlights saved to the knowledge box now carry a clickable link.',
        },
      },
      {
        domain: { zh: '想法输入框', en: 'Note editor' },
        text: {
          zh: '三行起，按内容撑高，长想法不用挤在一行里。',
          en: 'Starts at three lines and grows with the text, so a long note is not stuck in one row.',
        },
      },
      {
        domain: { zh: '书摘印章', en: 'Excerpt card' },
        text: {
          zh: '书摘展示窗去掉「bz 阅读」印章。',
          en: 'The excerpt card no longer stamps "bz Reader" on it.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '划词闪动', en: 'Selection jitter' },
        text: {
          zh: '拖选时正文横移、高亮忽大忽小，已恢复稳定。',
          en: 'Dragging a selection no longer shifts the page or makes the highlight jump in size.',
        },
      },
    ],
  },
  {
    version: '0.3.3',
    date: '2026-11-08',
    improved: [
      {
        domain: { zh: '搜索合并', en: 'One search box' },
        text: {
          zh: '本书与全库两档，书名、章节、标注与正文一次搜完。',
          en: 'Both scopes now search titles, chapters, highlights and body text in one go.',
        },
      },
      {
        domain: { zh: '搜索高亮', en: 'Search results' },
        text: {
          zh: '结果里的关键词加底色，没作者的书只显示书名。',
          en: 'Keywords are highlighted in the results, and a book with no author now shows just its title.',
        },
      },
      {
        domain: { zh: '搜索浮层', en: 'Search popover' },
        text: {
          zh: '关掉再打开，还停在原来的词、结果和位置。',
          en: 'Close the search popover and open it again: the same query, the same results, the same position.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '移动端滑杆', en: 'Sliders on mobile' },
        text: {
          zh: '设置页往下滚，手指扫过滑轨不再改字号与行距。',
          en: 'Scrolling the settings page no longer changes font size or line spacing when a finger brushes a slider.',
        },
      },
    ],
  },
  {
    version: '0.3.2',
    date: '2026-11-08',
    improved: [
      {
        domain: { zh: '书架头栏', en: 'Shelf header' },
        text: {
          zh: '进搜索、导入、统计、设置不再换头栏，页签和四颗图标一直在。',
          en: 'Search, import, stats and settings no longer swap the header — the tabs and the four icons stay right where they are.',
        },
      },
      {
        domain: { zh: '返回', en: 'Going back' },
        text: {
          zh: '再点一次亮着的那颗图标，就回到进来之前那一页。',
          en: 'Tap the lit icon again and you are back on the page you came from.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: 'iPhone 翻页', en: 'iPhone page turns' },
        text: {
          zh: '章节正文重新允许脚本，点按与滑动恢复响应。',
          en: 'Chapter documents may run scripts again, so taps and swipes respond on iPhone.',
        },
      },
      {
        domain: { zh: '首装读盘', en: 'First launch' },
        text: {
          zh: 'iPhone 第一次打开不再误报读取失败。',
          en: 'A fresh install on iPhone no longer reports a read failure.',
        },
      },
    ],
  },
  {
    version: '0.3.1',
    date: '2026-11-08',
    improved: [
      {
        domain: { zh: '朗读语言', en: 'Read-aloud language' },
        text: {
          zh: '按书的语言挑发音，英文按句号断句，不再一页念成一句。',
          en: 'Speech now follows the book’s own language, and English sentences are split at full stops instead of being read as one long page.',
        },
      },
      {
        domain: { zh: '弹窗读屏', en: 'Screen readers' },
        text: {
          zh: '弹窗补上读屏标签与焦点圈闭，键盘 Tab 不会跑出窗。',
          en: 'Dialogs now carry screen-reader labels and trap keyboard focus, so Tab can no longer wander out behind them.',
        },
      },
      {
        domain: { zh: '翻页方向', en: 'Page turning' },
        text: {
          zh: '点按、键盘、拖拽共用一条规则，从右往左的书不再翻反。',
          en: 'Tap, keyboard and drag now share one direction rule — right-to-left books no longer turn the wrong way.',
        },
      },
      {
        domain: { zh: '手势', en: 'Gestures' },
        text: {
          zh: '删掉双指捏合与 Ctrl+滚轮改字号，不再和系统缩放抢同一只手。',
          en: 'Pinch-to-zoom and Ctrl+scroll no longer change the font size, so they stop fighting the system zoom gesture.',
        },
      },
      {
        domain: { zh: '书架重绘', en: 'Shelf repaint' },
        text: {
          zh: '内容没变不再整页重画，封面墙翻起来更顺。',
          en: 'The shelf skips repainting when nothing changed, so scrolling a wall of covers feels smoother.',
        },
      },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-07',
    added: [
      {
        domain: { zh: '全书问答', en: 'Whole-book Q&A' },
        text: {
          zh: '在侧栏就能就整本书提问，回答附上出处，点一下跳到那一章。',
          en: 'Ask about the whole book right in the sidebar — answers cite their sources, and one click jumps to that chapter.',
        },
      },
      {
        domain: { zh: '全书索引', en: 'Book index' },
        text: {
          zh: '每本书单独建一份索引，向量化检索或 AI 信息压缩两种建法任选。',
          en: 'Each book gets its own index, built either from vector search or from AI compression.',
        },
      },
      {
        domain: { zh: '知识盒', en: 'Knowledge box' },
        text: {
          zh: '划词条里多出「存为名词 / 存为段落」，存进 bz 知识盒并回写双链。',
          en: 'The selection toolbar gains Save as term and Save as passage: entries land in bz’s knowledge box and link back to the highlight.',
        },
      },
      {
        domain: { zh: '文件失联', en: 'Missing files' },
        text: {
          zh: '书文件被移走时书卡打上角标，点一下重新定位。',
          en: 'A book whose file has moved away shows a badge on its card; tap it to point the plugin at the new location.',
        },
      },
      {
        domain: { zh: '沉浸提示', en: 'Immersive mode' },
        text: {
          zh: '进入沉浸模式时提示退出方式，桌面按 ESC、手机双指轻按。',
          en: 'Entering immersive mode now says how to leave: ESC on desktop, a two-finger tap on mobile.',
        },
      },
      {
        domain: { zh: '书卡直达', en: 'Open from the shelf' },
        text: {
          zh: '点书卡直接进阅读，不用再点一次「继续」。',
          en: 'Tap a book card to start reading — no second tap on Continue.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '书架去重', en: 'Shelf dedupe' },
        text: {
          zh: '同一份文件改名、换目录、复制一份，都只留一条记录。',
          en: 'A renamed, moved or copied file still keeps a single record on the shelf.',
        },
      },
      {
        domain: { zh: '移除书库', en: 'Removing books' },
        text: {
          zh: '改成移出书架，进度、划线、想法全留着，重新导入就接上。',
          en: 'Removing a book now only takes it off the shelf: progress, highlights and notes stay, and re-importing picks them up.',
        },
      },
      {
        domain: { zh: '划词条', en: 'Selection toolbar' },
        text: {
          zh: '去掉与「问 AI」重复的翻译入口。',
          en: 'Dropped the translate entry that duplicated Ask AI.',
        },
      },
      {
        domain: { zh: '手机', en: 'Mobile' },
        text: {
          zh: '正文上下留白收窄，底部不再重复让出安全区。',
          en: 'Tighter top and bottom margins in the text, and the bottom inset is no longer counted twice.',
        },
      },
      {
        domain: { zh: '目录', en: 'Contents' },
        text: {
          zh: '点目录时自动切到目录页签并顶到前面。',
          en: 'Tapping the contents switches to the Contents tab and brings it to the front.',
        },
      },
      {
        domain: { zh: '群入口', en: 'Community group' },
        text: {
          zh: '解锁弹层里的加群按钮常驻，文案统一成「QQ交流群」。',
          en: 'The unlock dialog always shows the group button, labelled QQ group.',
        },
      },
      {
        domain: { zh: 'AI 卡片', en: 'AI card' },
        text: {
          zh: '关掉卡片就停掉请求，不会在后台跑完照扣费。',
          en: 'Closing the card stops the request instead of letting it run — and bill — in the background.',
        },
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-05',
    added: [
      {
        domain: { zh: '双向链接', en: 'Wikilinks' },
        text: {
          zh: '划线可以复制成 `[[书#定位|原文]]` 双链，点一下跳回那一句，反链面板里也看得见。',
          en: 'Copy a highlight as a `[[book#locator|text]]` wikilink: clicking it jumps straight back to that sentence, and the link shows up in the backlinks pane.',
        },
      },
      {
        domain: { zh: '多语言', en: 'Languages' },
        text: {
          zh: '界面支持中文、繁體中文、English、日本語、Deutsch、Français、Español、Português 八种语言，可跟随 Obsidian 或手动选择。',
          en: 'The interface speaks eight languages — Chinese, Traditional Chinese, English, Japanese, German, French, Spanish and Portuguese — following Obsidian or picked by hand.',
        },
      },
      {
        domain: { zh: '划词工具条', en: 'Selection toolbar' },
        text: {
          zh: '划词和点划线合并成同一枚工具条，复制、AI、双链都在一处。',
          en: 'Selecting text and tapping a highlight now open the same toolbar, so copy, AI and wikilinks all live in one place.',
        },
      },
      {
        domain: { zh: '阅读页图标', en: 'Header icons' },
        text: {
          zh: '头栏图标扩到十项，可在设置里排序、收起，收起的进「⋮」菜单。',
          en: 'The reader header holds ten actions; reorder or hide them in Settings, and hidden ones move into the ⋮ menu.',
        },
      },
      {
        domain: { zh: '关于条', en: 'About bar' },
        text: {
          zh: '设置页顶部新增关于条，版本、GitHub、视频教程、交流群与更新日志收在一处。',
          en: 'A new About bar sits at the top of Settings, gathering the version, GitHub, video guide, community group and changelog in one place.',
        },
      },
      {
        domain: { zh: '更新日志', en: 'Changelog' },
        text: {
          zh: '升级后第一次打开书库时自动弹一次。',
          en: 'The first time you open your library after an update, the changelog pops up once.',
        },
      },
    ],
    improved: [
      {
        domain: { zh: '基础版', en: 'Free tier' },
        text: {
          zh: '单栏 / 双栏下放基础版，不再需要激活码。',
          en: 'Single and two-column layouts are now part of the free tier — no activation code needed.',
        },
      },
      {
        domain: { zh: '删除划线', en: 'Highlights' },
        text: {
          zh: '桌面改成贴字确认条，不再弹大卡。',
          en: 'Deleting a highlight on desktop now asks with an inline confirmation strip instead of a full dialog.',
        },
      },
      {
        domain: { zh: '书库', en: 'Library' },
        text: {
          zh: '头栏文字与图标放大一档，桌面排序拆成三颗平铺。',
          en: 'The library header is a notch larger, and desktop sorting is split into three flat buttons.',
        },
      },
      {
        domain: { zh: '设置', en: 'Settings' },
        text: {
          zh: '分组重新排序，阅读页图标移到外观之前。',
          en: 'Settings groups are reordered, with the reader icon moved ahead of Appearance.',
        },
      },
      {
        domain: { zh: '强调色', en: 'Accent color' },
        text: {
          zh: '从 5 档扩到 8 档，第一档叫「跟随 Obsidian」。',
          en: 'Accent colors grow from five to eight; the first one is called “Follow Obsidian”.',
        },
      },
      {
        domain: { zh: '朗读', en: 'Read aloud' },
        text: {
          zh: '语速与朗读跟随从排版浮层搬到设置页，单独成组。',
          en: 'Speech rate and follow-along moved from the typography popover into their own Settings group.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '阅读页', en: 'Reader' },
        text: {
          zh: '打开书不再自动展开侧栏与目录。',
          en: 'Opening a book no longer unfolds the sidebar and contents on its own.',
        },
      },
      {
        domain: { zh: '阅读页', en: 'Reader' },
        text: {
          zh: '导入后立即显示作者，滚动模式读完一章自动进下一章。',
          en: 'The author shows up as soon as a book is imported, and scroll mode moves to the next chapter when one ends.',
        },
      },
      {
        domain: { zh: '阅读页', en: 'Reader' },
        text: {
          zh: '重启后版式读本平台那一份，不再串到另一套。',
          en: 'After a restart the layout comes from this platform’s own settings instead of drifting to the other set.',
        },
      },
      {
        domain: { zh: '手机', en: 'Mobile' },
        text: {
          zh: '想法 / 书摘弹窗不再被输入法遮挡，正文底部让出安全区。',
          en: 'Note and excerpt dialogs are no longer covered by the keyboard, and body text leaves room for the safe area.',
        },
      },
      {
        domain: { zh: '书库', en: 'Library' },
        text: {
          zh: '筛选行不再被误判成手机，按窗口宽度摊开。',
          en: 'The filter row is no longer mistaken for a phone layout and spreads across the window width.',
        },
      },
      {
        domain: { zh: '目录迁移', en: 'Data folder' },
        text: {
          zh: '三个目录选择器恢复正常，迁移失败会回滚。',
          en: 'All three folder pickers work again, and a failed move rolls back.',
        },
      },
      {
        domain: { zh: 'AI 输入框', en: 'AI input' },
        text: {
          zh: '输入期间不再落盘，打一个字不会失焦。',
          en: 'Typing in the AI box no longer saves on every keystroke, so it stops losing focus mid-sentence.',
        },
      },
      {
        domain: { zh: '文件', en: 'Files' },
        text: {
          zh: '不再抢 `.txt` 扩展名。',
          en: 'The plugin no longer claims the `.txt` extension.',
        },
      },
      {
        domain: { zh: '备份', en: 'Backup' },
        text: {
          zh: '备份与恢复同时带上桌面与手机两套版式。',
          en: 'Backups and restores now carry both the desktop and mobile layout sets.',
        },
      },
    ],
  },
  {
    version: '0.1.2',
    date: '2026-11-04',
    improved: [
      {
        domain: { zh: '安装包', en: 'Bundle' },
        text: {
          zh: '渲染内核改走依赖打包，包体更小、装上更快。',
          en: 'The rendering core now ships as a bundled dependency — smaller download, faster install.',
        },
      },
    ],
    fixed: [
      {
        domain: { zh: '社区市场', en: 'Marketplace' },
        text: {
          zh: '修掉上架审核报的错，现在能搜到并正常安装。',
          en: 'Fixed the errors from the directory review; the plugin can be found and installed again.',
        },
      },
    ],
  },
  {
    version: '0.1.1',
    date: '2026-11-04',
    added: [
      {
        domain: { zh: '阅读', en: 'Reading' },
        text: {
          zh: 'EPUB 与 TXT 开箱即读，桌面和手机是同一个包。',
          en: 'EPUB and TXT open out of the box, from a single build for desktop and mobile.',
        },
      },
      {
        domain: { zh: '书架', en: 'Shelf' },
        text: {
          zh: '封面墙、继续阅读、分组筛选，一本书读到哪一眼就看到。',
          en: 'Cover wall, continue reading and group filters — see where you are in a book at a glance.',
        },
      },
      {
        domain: { zh: '标注', en: 'Highlights' },
        text: {
          zh: '四色划线、书签、想法；划过的话能带着定位复制成链接。',
          en: 'Four highlight colours, bookmarks and notes; copy a highlight as a link that keeps its position.',
        },
      },
      {
        domain: { zh: '排版', en: 'Typography' },
        text: {
          zh: '字号、行距、页边距、单双栏与竖排，边调边看。',
          en: 'Font size, line height, margins, one or two columns and vertical text — all adjusted live.',
        },
      },
      {
        domain: { zh: '笔记', en: 'Notes' },
        text: {
          zh: '划线导出成结构化的 Markdown，留在自己的笔记库里。',
          en: 'Export highlights as structured Markdown that stays in your own vault.',
        },
      },
      {
        domain: { zh: 'AI', en: 'AI' },
        text: {
          zh: '接自己的 OpenAI 兼容接口，划词提问、解释、翻译、摘要。',
          en: 'Plug in your own OpenAI-compatible endpoint to ask, explain, translate and summarise a selection.',
        },
      },
    ],
  },
];

/** 取与 version 完全相等的那个日志块；找不到 → null（调用方据此不弹、只记账） */
export function pickReleaseFor(
  releases: readonly ChangelogRelease[],
  version: string,
): ChangelogRelease | null {
  const target = normalizeVersion(version);
  if (!target) return null;
  return releases.find((r) => normalizeVersion(r?.version || '') === target) || null;
}

/** 这一版有多少条改动（三段求和） */
export function releaseEntryCount(release: ChangelogRelease): number {
  return (release.added?.length || 0) + (release.improved?.length || 0) + (release.fixed?.length || 0);
}

export type ChangelogPlan =
  /** 弹：等到第一次进书库时把 version 这一版推给用户 */
  | { action: 'show'; version: string }
  /** 只记账：把记录推到 version，别打扰 */
  | { action: 'record'; version: string }
  /** 什么都不做 */
  | { action: 'skip'; version: '' };

/**
 * 该不该弹（见文件头的判定表）。
 *
 * `freshInstall` 必须由 onload 时「data.json 存不存在」来给：
 * 光看 seen 为空分不出「新装」与「老库第一次跑到这个功能」。
 */
export function planChangelog(input: {
  current: string;
  seen: string;
  freshInstall: boolean;
}): ChangelogPlan {
  const current = normalizeVersion(input.current);
  if (!current) return { action: 'skip', version: '' };
  if (input.freshInstall) return { action: 'record', version: current };
  const seen = normalizeVersion(input.seen);
  if (!seen) return { action: 'show', version: current };
  const cmp = compareVersions(current, seen);
  if (cmp > 0) return { action: 'show', version: current };
  if (cmp < 0) return { action: 'record', version: current };
  return { action: 'skip', version: '' };
}
