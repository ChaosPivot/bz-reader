import { describe, expect, it, vi } from 'vitest';

/* 设置页会读授权状态；测试里用一个可变开关模拟解锁前后。
   只换三个结论函数，发行信息（群号、仓库地址）仍走真实常量——
   「关于」组显示的就是它们，钉死一份假值等于什么都没测。 */
const entState = vi.hoisted(() => ({ unlocked: false, patron: false, name: '', code: 'BZR2.old-code' }));
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...actual,
    can: () => entState.unlocked,
    entitlement: () => ({
      tier: entState.unlocked ? 'paid' : 'free',
      unlocked: entState.unlocked,
      patron: entState.patron,
      name: entState.name || undefined,
      license: entState.code,
    }),
    tierText: () => (entState.unlocked ? '高级版已激活' : '当前未激活'),
  };
});

import { ACCENT_OPTIONS, DEFAULT_PREFS } from '../src/data/prefs';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { HIGHLIGHT_COLORS } from '../src/data/notes';
import { viewSettings } from '../src/shell/render/settings';
import { headerActionSpec, type HeaderActionId } from '../src/view/header-actions';

const html = (relicense = false, settings = DEFAULT_SETTINGS, pen = 'amber'): string =>
  viewSettings({
    prefs: DEFAULT_PREFS,
    settings,
    pen,
    hotkeys: [],
    relicense,
    version: '0.1.2',
  });

describe('扫描页识别', () => {
  it('识别方式如实显示用户点的那个，地址空也不悄悄弹回', () => {
    const out = html(false, {
      ...DEFAULT_SETTINGS,
      pdfOcr: { ...DEFAULT_SETTINGS.pdfOcr, engine: 'http', url: '' },
    });
    /* 选中态是按钮自己的 class="on"；回退了就会挂在 deepseek 那颗上 */
    expect(out).toContain('class="on" data-act="setocr" data-k="pdfOcrEngine" data-v="http"');
    expect(out).not.toContain('class="on" data-act="setocr" data-k="pdfOcrEngine" data-v="deepseek"');
  });

  it('外部服务这一档带「自部署」的复制提示词按钮', () => {
    const out = html(false, {
      ...DEFAULT_SETTINGS,
      pdfOcr: { ...DEFAULT_SETTINGS.pdfOcr, engine: 'http', url: '' },
    });
    expect(out).toContain('data-act="ocrcopyprompt"');
  });

  it('「自部署」只在外部 OCR 服务那一档出现，官方 OCR 时别摆一条没用的复制', () => {
    const out = html(false, { ...DEFAULT_SETTINGS, pdfOcr: { ...DEFAULT_SETTINGS.pdfOcr, engine: 'deepseek' } });
    expect(out).not.toContain('data-act="ocrcopyprompt"');
  });

  it('官方 OCR 有自己的地址与密钥两个输入框，不借用 AI 组', () => {
    const out = html(false, {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_SETTINGS.ai, apiKey: 'sk-ai' },
      pdfOcr: { ...DEFAULT_SETTINGS.pdfOcr, engine: 'deepseek', apiKey: 'sk-ocr' },
    });
    expect(out).toContain('data-k="pdfOcr.baseUrl"');
    expect(out).toContain('data-k="pdfOcr.model"');
    expect(out).toContain('data-k="pdfOcr.apiKey"');
    expect(out).toContain('sk-ocr');
  });
});

describe('界面语言', () => {
  it('九档都在：跟随 Obsidian + 八种语言', () => {
    const out = html();
    expect(out).toContain('data-act="setlang"');
    for (const v of ['auto', 'zh', 'zh-TW', 'en', 'ja', 'de', 'fr', 'es', 'pt']) {
      expect(out, v).toContain(`data-k="language" data-v="${v}"`);
    }
  });

  it('每种语言用**自称**标注：德语写 Deutsch，写「德语」等于只翻给中文用户看', () => {
    const out = html();
    for (const name of ['繁體中文', 'Deutsch', '日本語', 'Français', 'Español', 'Português']) {
      expect(out, name).toContain(`>${name}<`);
    }
    expect(out).not.toContain('>德语<');
    expect(out).not.toContain('>葡萄牙语<');
  });

  it('语言选择器在设置页里只有一处，不重复渲染', () => {
    const out = html();
    expect((out.match(/data-act="setlang"/g) ?? []).length).toBe(9);
  });

  it('当前语言那一档是选中态', () => {
    const out = html(false, { ...DEFAULT_SETTINGS, language: 'ja' });
    expect(out).toMatch(/class="on" data-act="setlang" data-k="language" data-v="ja"/);
    expect(out).not.toMatch(/class="on" data-act="setlang" data-k="language" data-v="zh"/);
  });

  it('默认（auto）时选中的是跟随 Obsidian', () => {
    const out = html();
    expect(out).toMatch(/class="on" data-act="setlang" data-k="language" data-v="auto"/);
  });

  /* 2026-11-05：语言组底部那行「选跟随 Obsidian 时由宿主语言决定……」整行去掉。
     语言包里的词条仍留着（其他语言也要有同一个 key），这里只钉界面不再渲染它。 */
  it('不再渲染语言说明那行（只留选择器本身）', () => {
    const out = html();
    expect(out).not.toContain('由宿主语言决定');
    expect(out).not.toContain('命令名需重启 Obsidian 才更新');
  });
});

describe('设置页渲染', () => {
  it('导出目录与数据目录都有文件夹选择钮', () => {
    const out = html();
    expect(out).toContain('data-act="pickexportdir"');
    expect(out).toContain('data-act="pickdatadir"');
    expect(out).toContain('data-act="pickimportdir"');
  });

  it('三个目录都不给手输框，只能从清单里选', () => {
    const out = html();
    expect(out).not.toContain('data-role="datadir"');
    expect(out).not.toContain('data-k="exportDir"');
    /* 导入位置从来没有输入框，这条防回归 */
    expect(out).not.toContain('data-k="importDir"');
  });

  /* 2026-11-09：备份说明原来排在调试开关的说明下面，像是两件事共用一段解释。
     现在它紧跟「备份与恢复」那一行，读的人知道这句说的是备份。 */
  it('备份说明紧贴备份行，落在调试开关之前', () => {
    const out = html();
    const backupAt = out.indexOf('data-act="backup"');
    const hintAt = out.indexOf('备份含书架、进度、标注、收藏与目标');
    const debugAt = out.indexOf('data-k="debugLog"');
    expect(backupAt).toBeGreaterThan(-1);
    expect(hintAt).toBeGreaterThan(backupAt);
    expect(debugAt).toBeGreaterThan(hintAt);
  });

  /* 调试开关原来挂着一段「会记触摸、选区、翻页、debug.json」的说明。
     用户只留一句「只在排查问题时打开」。 */
  it('调试项只剩一句「只在排查问题时打开」', () => {
    const out = html();
    expect(out).toContain('<label>调试</label>');
    expect(out).toContain('只在排查问题时打开。');
    expect(out).not.toContain('debug.json');
    expect(out).not.toContain('触摸、选区、翻页与跳转');
  });

  /* 2026-11-17：原来问答、检索各留一行结果，检索那行只会在没装 bz 时
     报一句「建不了索引」——用户看不懂也帮不上忙，整行删掉，探测只留问答。 */
  it('高级版：AI 组有连接测试按钮，只报问答一行结果', () => {
    entState.unlocked = true;
    try {
      const out = html();
      expect(out).toContain('data-act="aiprobe"');
      expect(out).toContain('data-role="aiprobe-chat"');
      expect(out).not.toContain('data-role="aiprobe-embed"');
      expect(out).not.toContain('<label>检索</label>');
    } finally {
      entState.unlocked = false;
    }
  });

  /* 2026-11-17：三张引擎卡的图标名曾写成 cloud / server / monitor，
     自绘图标表里没有这三枚，于是渲染出三个 16px 空壳——真机上就是标题
     上方一块空白。断言「卡里的 svg 必须有形状」，再犯就红。 */
  it('朗读三张引擎卡都画得出图标，不留空壳', () => {
    const out = html();
    const cards = out.split('class="bzs-engcard').slice(1);
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(card).toMatch(/bzs-engicon"><svg[^>]*>\s*<(path|rect|circle)/);
    }
  });

  it('基础版：AI 配置区开放，用户能填自己的密钥', () => {
    entState.unlocked = false;
    const out = html();
    /* 2026-11-23：解释/翻译/摘要下放基础版，必须能填密钥才用得上。
       配置区不再整组灰化，下拉与密钥框都可改，连接测试按钮也在。 */
    expect(out).not.toMatch(/class="bzs-setgrp is-locked"[^>]*data-act="unlock" data-mode="ai"/);
    expect(out).not.toMatch(/data-k="ai\.provider"[^>]*disabled/);
    expect(out).not.toMatch(/data-k="ai\.apiKeys\.deepseek"[^>]*readonly/);
    expect(out).toContain('data-act="aiprobe"');
  });

  it('placeholder 说人话：自定义地址、模型名、密钥都有', () => {
    const out = html(false, { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'custom' } });
    expect(out).toContain('placeholder="https://api.example.com/v1"');
    expect(out).toContain('placeholder="填写你的账号可用的模型名"');
    expect(out).toContain('placeholder="填写 API 密钥"');
  });

  it('朗读语速与朗读跟随在设置页，单成一组', () => {
    const out = html();
    expect(out).toContain('<h3>朗读</h3>');
    expect(out).toContain('data-k="ttsRate"');
    expect(out).toContain('data-k="ttsFollow"');
  });

  it('阅读页图标可以排序与收起', () => {
    const out = html();
    expect(out).toContain('<h3>阅读页图标</h3>');
    expect(out).toContain('data-act="headertoggle"');
    expect(out).toContain('data-act="headermove"');
  });

  /* 2026-11-11：阅读页右上角只画图标、不写字。设置页这一组如果只有文字，
     用户没法把「目录」和那颗 list 图标对上，所以每行标题前补一枚同款图标。 */
  it('每个图标行标题前都挂一枚与头栏同款的图标', () => {
    const out = html();
    /* 只数「阅读页图标」这一组：划词工具条的自定义行也带 bzs-hicon，
       混在全页里会把 16 数成 24（2026-11-29）。 */
    const start = out.indexOf('<h3>阅读页图标</h3>');
    const end = out.indexOf('<h3>', start + 1);
    const group = out.slice(start, end < 0 ? undefined : end);
    const slots = [...group.matchAll(/<span class="bzs-hicon" data-icon="([^"]+)"><\/span>/g)].map((m) => m[1]);
    expect(slots).toHaveLength(16);
    /* 顺序跟动作表一致：第一行是目录（list），第二行是版式（type），第三行是搜索 */
    expect(slots.slice(0, 3)).toEqual(['list', 'type', 'search']);
    /* 图标名直接从动作表取，不在设置页另抄一份 */
    for (const id of ['para', 'paraBook', 'tts', 'bookmap', 'guide', 'immersive', 'library']) {
      expect(out, id).toContain(`data-icon="${headerActionSpec(id as HeaderActionId).icon}"`);
    }
  });

  it('阅读页图标列出全部十六项（含 PDF 五颗与对照书籍 / 朗读 / 鸟瞰 / 导读 / 沉浸 / 返回书架）', () => {
    const out = html();
    for (const id of [
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
      'thumb',
      'copy',
      'history',
      'export',
      'ocr',
    ]) {
      expect(out, id).toContain(`data-k="${id}"`);
    }
    expect((out.match(/data-act="headertoggle"/g) ?? []).length).toBe(16);
  });

  it('PDF 单成一组：翻页 / 单双页 / 开书缩放 / 批注 / 反链 / 导出倍率 / 自动复制链接 / 别名都在里面', () => {
    const out = html();
    expect(out).toContain('<h3>PDF</h3>');
    for (const k of [
      'pdfFlow',
      'pdfSpread',
      'pdfZoom',
      'pdfAnnots',
      'pdfBacklinks',
      'pdfExportScale',
      'pdfAutoLink',
      'pdfLinkLabel',
    ]) {
      expect(out, k).toContain(`data-k="${k}"`);
    }
    /* 这六项不该还留在「外观」组里 */
    const start = out.indexOf('<h3>外观</h3>');
    const lookGroup = out.slice(start, out.indexOf('<h3>', start + 1));
    expect(lookGroup).not.toContain('data-k="pdfAutoLink"');
    expect(lookGroup).not.toContain('data-k="pdfZoom"');
  });

  it('基础版：PDF 组整组灰化，点击弹高级功能说明', () => {
    entState.unlocked = false;
    const out = html();
    /* 2026-11-10：PDF 在对照表里单独成段，锁标指向那一小段（mode 'pdf'），
       不再借用「更多格式」那一行。
       2026-11-17：扫描页识别并进 PDF 后，锁只挂在「阅读」「导出与链接」
       两块上——扫描页识别不在付费门里，整卡上锁会把它一起关掉。 */
    expect((out.match(/class="bzs-sub is-locked"[^>]*data-act="unlock" data-mode="pdf"/g) ?? []).length).toBe(2);
    expect(out).not.toMatch(/class="bzs-setgrp[^"]*is-locked"[^>]*data-mode="pdf"/);
    /* 扫描页识别的输入框照旧可用（基础版也能认扫描页） */
    expect(out).toMatch(/data-k="pdfOcr\.apiKey"/);
    entState.unlocked = false;
  });

  it('PDF 组三套分段控件都带窄栏折行 class，长标签组可单独收窄', () => {
    const out = html();
    /* 四档一组（开书缩放）、三档三组（链接别名 / 导出倍率 / 暗色模式）：
       手机上 label 最长 144px，同行布局会把控件挤成一列。这些 class 是窄栏
       两行布局的挂点，缺一个就会退回「四档竖成一条」。 */
    expect((out.match(/bzs-seg-pdf4/g) ?? []).length).toBe(1);
    expect((out.match(/bzs-seg-pdf3/g) ?? []).length).toBe(3);
    expect((out.match(/bzs-seg bzs-seg-wrap/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(out).toContain('bzs-setgrp-pdf');
    /* 「复制链接（页 / 视图 / 嵌入 / 标注）」那行标签最长，需要定点放开折行 */
    expect(out).toContain('bzs-setgrp-header');
  });

  it('链接别名的 emoji 档已从设置里收起，只列原文 / 页码 / 书名 + 页码', () => {
    const out = html();
    const at = out.indexOf('data-k="pdfLinkLabel"');
    expect(at).toBeGreaterThan(0);
    /* 只按类名前缀找行首：这一行现在挂着 is-segrow（窄栏两行布局的挂点），
       写死 `class="bzs-setrow"` 会退到上一行去，切片把两行一起吃进来。 */
    const rowStart = out.lastIndexOf('<div class="bzs-setrow', at);
    const row = out.slice(rowStart, out.indexOf('</div>', at));
    /* 「只藏图标、不删能力」：三段按钮里不再出现 📖 与 emoji 值，
       但 prefs 仍认识 'emoji'（见 tests/prefs.test.ts）。 */
    expect(row).not.toContain('📖');
    expect(row).not.toContain('data-v="emoji"');
    expect((row.match(/data-v="/g) ?? []).length).toBe(3);
    expect(row).toContain('bzs-seg-pdf3');
    expect(row).not.toContain('bzs-seg-pdf4');
  });

  /* 「阅读页图标」是阅读页外观的一部分，但与快捷键同属「调完马上去用」的
     细项：收在页尾、紧挨快捷键上面，滚到底一次就能把两边都调完。 */
  it('分组顺序：阅读页图标紧挨在快捷键上方', () => {
    const out = html();
    const order = [...out.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
    expect(order[order.length - 1]).toBe('快捷键');
    expect(order[order.length - 2]).toBe('阅读页图标');
  });

  it('收起的去向写明是 Obsidian 自带的 ⋮，不是插件自己的菜单', () => {
    const out = html();
    expect(out).toContain('最右侧 ⋮');
    expect(out).not.toContain('进右上角 ⋮');
  });

  it('三个目录的「迁移」按钮已去掉（改由选不同目录时二次确认）', () => {
    const out = html();
    expect(out).not.toContain('datadirmove');
    expect(out).not.toContain('datadomigrate');
  });

  it('不再出现「关于这一版」与它的说明', () => {
    const out = html();
    expect(out).not.toContain('关于这一版');
    expect(out).not.toContain('不联网、不上传');
  });

  it('滑杆渲染时就带上 --fill（否则圆点和已填充段对不上）', () => {
    const out = html();
    expect(out).toMatch(/data-k="fontSize"[^>]*--fill:\d/);
  });

  it('排版组有段间距滑杆，0 显示沿用原文', () => {
    const out = html();
    expect(out).toContain('data-k="paragraphSpacing"');
    expect(out).toContain('段间距');
    expect(out).toContain('沿用原文');
  });

  /* 插件已不再注册 Obsidian 原生设置页，这里是填激活码的唯一入口。
     一旦这组被删或改名，用户就无处可激活——所以钉死输入框与按钮。 */
  it('未激活时给出激活码输入框与激活按钮', () => {
    const out = html();
    expect(out).toContain('<h3>授权</h3>');
    expect(out).toContain('data-role="license"');
    expect(out).toContain('data-act="activate"');
  });

  /* 2026-11-23：解释/翻译/摘要下放基础版，AI 配置区向基础版开放填写，
     否则用户填不了密钥、下放的功能用不上。高级功能仍在各自入口拦截。 */
  it('基础版：AI 组可填，服务商与各输入框都不再只读 / 禁用', () => {
    entState.unlocked = false;
    const out = html(false, { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'custom' } });
    expect(out).toContain('<h3>AI 助手</h3>');
    expect(out).not.toMatch(/data-k="ai\.provider"[^>]*disabled/);
    for (const k of ['ai.baseUrl', 'ai.model', 'ai.apiKey']) {
      expect(out, k).not.toMatch(new RegExp(`data-k="${k.replace('.', '\\.')}"[^>]*readonly`));
    }
    expect(out).not.toContain('data-act="aifetchmodels" disabled');
    expect(out).not.toContain('data-act="setai"');
    expect(out).not.toContain('data-act="aimodels"');
  });

  it('基础版：AI 组里没有查看 / 对照按钮', () => {
    entState.unlocked = false;
    const out = html();
    const start = out.indexOf('<h3>AI 助手</h3>');
    const next = out.indexOf('<h3>', start + 1);
    const aiGroup = out.slice(start, next < 0 ? undefined : next);
    expect(aiGroup).not.toContain('data-act="unlock"');
    expect(aiGroup).not.toContain('查看');
    expect(aiGroup).not.toContain('对照');
  });

  it('基础版：AI 组不再有「状态」描述行', () => {
    entState.unlocked = false;
    const out = html();
    const start = out.indexOf('<h3>AI 助手</h3>');
    const next = out.indexOf('<h3>', start + 1);
    const aiGroup = out.slice(start, next < 0 ? undefined : next);
    expect(aiGroup).not.toContain('<label>状态</label>');
    expect(aiGroup).not.toContain('高级版功能 · 配置会保存在本地');
  });

  it('解锁后 AI 输入框可编辑，且不再提示解锁', () => {
    entState.unlocked = true;
    const out = html();
    for (const k of ['ai.baseUrl', 'ai.model', 'ai.apiKey']) {
      expect(out).not.toMatch(new RegExp(`data-k="${k.replace('.', '\\.')}"[^>]*readonly`));
    }
    expect(out).not.toContain('data-act="unlock"');
    entState.unlocked = false;
  });
});

/**
 * AI 组（2026-11-19 从 bz 主仓移植服务商注册表）。
 *
 * 这里钉三件事：服务商下拉 + 当前家密钥 / 测试连接 + 模型配置（含获取
 * 模型名 / 最大输出 / 思考档位）都按当前服务商渲染；各家的覆盖值取自
 * 对应槽位，不串行。
 */
describe('AI 组：服务商注册表', () => {
  it('服务商下拉 + 当前家密钥 + 测试连接 + 获取模型名 + token + 思考档位', () => {
    const out = html();
    expect(out).toContain('data-k="ai.provider"');
    expect(out).toContain('data-k="ai.apiKeys.deepseek"');
    expect(out).toContain('data-act="aiprovtest"');
    expect(out).toContain('data-act="aifetchmodels"');
    expect(out).toContain('data-k="ai.maxTokensOverrides.deepseek"');
    expect(out).toContain('data-k="ai.thinkingOverrides.deepseek"');
    expect(out).not.toContain('data-k="ai.key"');
  });

  it('接入行排在模型配置行之前', () => {
    const out = html();
    expect(out.indexOf('data-k="ai.provider"')).toBeLessThan(out.indexOf('data-act="aifetchmodels"'));
  });

  it('密钥与覆盖值来自设置里对应家的槽位', () => {
    const out = html(false, {
      ...DEFAULT_SETTINGS,
      ai: {
        ...DEFAULT_SETTINGS.ai,
        provider: 'openai',
        apiKeys: { openai: 'sk-1' },
        modelOverrides: { openai: 'chat-x' },
        maxTokensOverrides: { openai: 4096 },
      },
    });
    expect(out).toContain('value="sk-1"');
    expect(out).toContain('value="chat-x"');
    expect(out).toContain('value="4096"');
  });
});

/**
 * 关于组（2026-11-05）。
 *
 * 设置页顶部一条横跨两栏的带子，四个出口：GitHub / 视频教程 / 交流群 /
 * 更新日志。版本号与授权徽章跟在「关于」后面——用户想知道「我这是哪一版、
 * 买没买」时就往这儿看一眼，不用先翻到页尾的授权组。
 */
describe('关于组', () => {
  /** 截出「关于」组那一段：只看组内，不误判别的组 */
  function aboutGroup(out: string): string {
    const start = out.indexOf('<h3>关于</h3>');
    const next = out.indexOf('<h3>', start + 1);
    return out.slice(start, next < 0 ? undefined : next);
  }

  it('是设置页第一组，且横跨两栏', () => {
    const out = html();
    expect(out.indexOf('<h3>关于</h3>')).toBeLessThan(out.indexOf('<h3>版式</h3>'));
    expect(out).toMatch(/<div class="[^"]*\bwide\b[^"]*">\s*<h3>关于<\/h3>/);
  });

  it('四个出口都在：GitHub / 视频教程 / QQ 交流群 / 更新日志', () => {
    const g = aboutGroup(html());
    for (const act of ['aboutgithub', 'aboutvideo', 'copygroup', 'changelog']) {
      expect(g, act).toContain(`data-act="${act}"`);
    }
  });

  it('版本号与授权徽章跟在「关于」后面', () => {
    const g = aboutGroup(html());
    expect(g).toContain('v0.1.2');
    expect(g).toContain('基础版');
  });

  it('已激活：徽章写「高级版」', () => {
    entState.unlocked = true;
    expect(aboutGroup(html())).toContain('高级版');
    entState.unlocked = false;
  });

  it('视频教程已是真入口：不再标「制作中」，点击交给动作层', () => {
    const g = aboutGroup(html());
    expect(g).not.toContain('制作中');
    expect(g).not.toMatch(/data-act="aboutvideo"[^>]*data-href/);
  });

  it('QQ 交流群把群号直接印出来（不依赖短链，短链实测 404）', () => {
    const g = aboutGroup(html());
    expect(g).toContain('QQ 交流群');
    expect(g).toContain('1130883117');
  });

  /* 2026-11-05：GitHub 项只留名字。后面那串 owner/repo 是点开前做判断用的，
     但设置页的「关于」是一条带四个出口的题头，挂上路径会被读成一段网址。
     仓库地址仍在点击行为里（openRepo），点开就是。 */
  it('GitHub 只写名字，不再挂仓库路径小字', () => {
    const g = aboutGroup(html());
    expect(g).toContain('<b>GitHub</b>');
    expect(g).not.toContain('yeshimei/bz-reader');
  });
});

/**
 * 更新日志入口。
 *
 * 弹窗只在升级后第一次进书库自动出现一次，没有常驻入口就再也找不回来。
 * 2026-11-05 从「数据」组挪进「关于」组：它讲的是「这一版改了什么」，
 * 跟导出目录、备份恢复不是一类事，所以整条搬去了「关于」。
 */

/**
 * 数据组 · 说明文字（2026-11-05 定稿）。
 *
 * 更新日志入口不在这组了，说明文字只留备份那一条。文案是用户挑定的定稿，
 * 别再改回长句。
 */
describe('数据组 · 说明文字', () => {
  /** 截出「数据」组那一段：只看组内，不误判别的组 */
  function dataGroup(out: string): string {
    const start = out.indexOf('<h3>数据</h3>');
    const next = out.indexOf('<h3>', start + 1);
    return out.slice(start, next < 0 ? undefined : next);
  }

  /* 主分支上这条原本是「整页都不许有 data-act="changelog"」——那时入口被删光了。
     现在入口搬到了「关于」，所以断言收窄成「这一组没有它」。 */
  it('不再画「更新日志」入口（行与按钮都不见）', () => {
    expect(dataGroup(html())).not.toContain('data-act="changelog"');
    expect(dataGroup(html())).not.toContain('更新日志');
  });

  it('说明文字只讲备份：范围与不备份的东西', () => {
    const group = dataGroup(html());
    expect(group).toContain('备份含书架、进度、标注、收藏与目标。不含激活码和 AI Key，换设备需重填。');
    expect(group).not.toContain('导入的书');
    expect(group).not.toContain('改数据目录');
  });

  it('入口搬到了「关于」组，全页仍只有一个', () => {
    const out = html();
    expect(out.slice(0, out.indexOf('<h3>版式</h3>'))).toContain('data-act="changelog"');
    expect((out.match(/data-act="changelog"/g) ?? []).length).toBe(1);
  });
});

/**
 * 已激活的人也必须能换码：先用群里的 7 天试用，再买正式版——
 * 如果输入框只读、又没有激活按钮，用户就卡在「买了却填不进去」。
 */
describe('授权组 · 注销与去购买（与 bill / review 对齐）', () => {
  /** 只取「授权」这一组，别让别的组的 data-act 混进来 */
  const licGroup = (out: string): string => {
    const start = out.indexOf('<h3>授权</h3>');
    const next = out.indexOf('<h3>', start + 1);
    return out.slice(start, next < 0 ? undefined : next);
  };

  it('未激活且有码：激活码行给「注销」，高级版行给「去购买」', () => {
    entState.unlocked = false;
    entState.code = 'BZR2.old-code';
    const group = licGroup(html());
    expect(group).toContain('data-act="clearlicense"');
    expect(group).toContain('data-act="buy"');
    /* 两颗按钮各自独立：去购买不改变授权，注销才清码 */
    expect(group).toContain('data-act="activate"');
  });

  it('没码时不摆一颗灰的注销：无码可清', () => {
    entState.unlocked = false;
    entState.code = '';
    const group = licGroup(html());
    expect(group).not.toContain('data-act="clearlicense"');
    /* 高级版行照旧在，只是没有码那行的事 */
    expect(group).toContain('data-act="buy"');
    entState.code = 'BZR2.old-code';
  });

  it('已激活：重新激活与注销并存，两颗不是互斥态', () => {
    entState.unlocked = true;
    entState.code = 'BZR2.old-code';
    const group = licGroup(html());
    expect(group).toContain('data-act="relicense"');
    expect(group).toContain('data-act="clearlicense"');
    expect(group).not.toContain('data-act="buy"');
    entState.unlocked = false;
  });
});

describe('授权组 · 重新激活', () => {
  it('已激活：输入框只读，但给出「重新激活」', () => {
    entState.unlocked = true;
    const out = html(false);
    expect(out).toMatch(/data-role="license"[^>]*readonly/);
    expect(out).toContain('data-act="relicense"');
    expect(out).toContain('重新激活');
    expect(out).not.toContain('data-act="activate"');
    entState.unlocked = false;
  });

  it('点了「重新激活」：输入框可编辑，原码保留，只给激活', () => {
    entState.unlocked = true;
    const out = html(true);
    expect(out).not.toMatch(/data-role="license"[^>]*readonly/);
    expect(out).toContain('data-act="activate"');
    expect(out).not.toContain('data-act="cancelrelicense"');
    expect(out).toContain('value="BZR2.old-code"');
    entState.unlocked = false;
  });
});

/**
 * 单列折叠（2026-12-02）：两列列流与页内索引条一起退场。
 *
 * 原来是「两列各自成流 + 顶部胶囊索引」：14 个组各占一屏，索引条又长得
 * 像第二排页签。现在一列折叠组，组头一行交代「组名 · 现状 · 项数」，
 * 收起时整页只剩十五行。这一组钉两件事：
 *   · 只有一个折叠容器，不再有列；
 *   · 组的先后顺序（= 逐个展开后的阅读顺序）与原型 v4 一致。
 */
describe('设置页 · 单列折叠顺序', () => {
  it('最外层是设置页容器，组都装在单列折叠容器里', () => {
    const out = html();
    expect(out.startsWith('<div class="bzs-set-page">')).toBe(true);
    expect((out.match(/class="bzs-set-folds"/g) ?? []).length).toBe(1);
    expect(out).not.toContain('class="bzs-set-col"');
    expect(out).not.toContain('class="bzs-set-grid"');
  });

  /* 顺序就是逐个展开后的阅读顺序：本机设置 → 读什么格式 → 接什么服务
     → 页尾杂项。朗读 2026-11-11 从「PDF 之后」挪到「AI 之上」；bz 组
     2026-11-13 从 AI 组里抽出来；2026-11-22 下载与功能并组，原来的
     「插件」组拆成 bz 与 bz review。 */
  it('组分顺序：本机设置、读什么格式、接什么服务、页尾杂项', () => {
    const out = html();
    const order = [...out.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
    expect(order).toEqual([
      '关于',
      '界面',
      '版式',
      '外观',
      '墨水屏',
      '标注',
      '数据',
      'PDF',
      '漫画',
      '朗读',
      'AI 助手',
      'bz',
      'bz review',
      'bz home',
      '授权',
      '阅读页图标',
      '快捷键',
    ]);
    /* 扫描页识别并进 PDF 之后不再单独成组（2026-11-17） */
    expect(order).not.toContain('扫描页识别');
  });

  it('关于条排在第一组之前，阅读页图标与快捷键是页尾两组', () => {
    const out = html();
    expect(out.indexOf('<h3>关于</h3>')).toBeLessThan(out.indexOf('<h3>界面</h3>'));
    expect(out.indexOf('<h3>阅读页图标</h3>')).toBeGreaterThan(out.indexOf('<h3>授权</h3>'));
    expect(out.indexOf('<h3>快捷键</h3>')).toBeGreaterThan(out.indexOf('<h3>阅读页图标</h3>'));
  });

  it('不再有单独的「插件」组（已拆成 bz / bz review）', () => {
    expect(html()).not.toContain('<h3>插件</h3>');
  });
});

/**
 * 「摘录链接」一行的回收（2026-11-05）。
 *
 * 这一档没有任何可操作项，只是一句说明；它讲的双链能力在复制书摘时本来
 * 就生效，占着一行反而让人以为有个开关可调。整行删掉，语言包里的词条
 * 留着（八个包的 key 集合必须一致）。
 */
describe('标注组 · 不再有摘录链接说明', () => {
  /** 截出「标注」组那一段：只看组内，不误判别的组 */
  function marksGroup(out: string): string {
    const start = out.indexOf('<h3>标注</h3>');
    const next = out.indexOf('<h3>', start + 1);
    return out.slice(start, next < 0 ? undefined : next);
  }

  it('整行不见：标签与说明都不再渲染', () => {
    const out = html();
    expect(out).not.toContain('摘录链接');
    expect(out).not.toContain('反链面板也看得见');
  });

  it('同组其余项没被误删：画笔、导出目录、带想法', () => {
    const g = marksGroup(html());
    for (const marker of ['data-act="setpen"', 'data-act="pickexportdir"', 'data-k="exportComments"']) {
      expect(g, marker).toContain(marker);
    }
  });
});

/**
 * 多档位选项按格子下限排行（2026-11-05）。
 *
 * 窄窗下书架内容区只剩 900 左右，两列各 457：语言那排四个一行，每格
 * 只有 75px，「跟随 Obsidian」画到了右边那格上——真机截图是一行字叠一行字。
 * 现在语言、强调色、笔色三组都挂 bzs-seg-wrap，由 CSS 按 88px 的格子下限
 * 算列数（放不下就少一列，不硬挤）。
 *
 * 这里钉的是「三组都拿到了这个类」：以后加档位时漏挂，窄窗那格就又会叠字，
 * 而单测跑得出来，不用等到真机截图。
 */
describe('多档位选项 · 窄窗按格子下限排行', () => {
  /** 截出某一组：从它的 h3 到下一个 h3 */
  function group(out: string, title: string): string {
    const start = out.indexOf(`<h3>${title}</h3>`);
    const next = out.indexOf('<h3>', start + 1);
    expect(start, title).toBeGreaterThan(-1);
    return out.slice(start, next < 0 ? undefined : next);
  }

  it('语言（9 档）、强调色（8 档）、笔色（5 档）都带 bzs-seg-wrap', () => {
    const out = html();
    const cases: Array<[string, string]> = [
      ['界面', 'data-act="setlang"'],
      ['外观', 'data-k="accent"'],
      ['标注', 'data-act="setpen"'],
    ];
    for (const [title, marker] of cases) {
      const g = group(out, title);
      expect(g, title).toContain('class="bzs-seg bzs-seg-wrap"');
      expect(g, title).toContain(marker);
    }
    /* 档位数量没变：wrap 只是排版，不许顺手删档 */
    expect((group(out, '界面').match(/data-act="setlang"/g) ?? []).length).toBe(9);
    expect((group(out, '外观').match(/data-act="setpref" data-k="accent"/g) ?? []).length).toBe(
      ACCENT_OPTIONS.length,
    );
    expect((group(out, '标注').match(/data-act="setpen"/g) ?? []).length).toBe(HIGHLIGHT_COLORS.length);
  });

  it('两档的单行分段不挂 wrap：两端 / 居左仍平分一行', () => {
    const g = group(html(), '版式');
    const alignRow = g.slice(g.indexOf('>对齐<'), g.indexOf('>方向<'));
    expect(alignRow).not.toContain('bzs-seg-wrap');
    expect(alignRow).toContain('class="bzs-seg"');
  });

  /* 2026-12-02：字体四档是例外——手机窄栏里 flex 会排成「3 + 1」，
     改挂 wrap + bzs-seg-2，宽栏一行四档、窄栏 2×2。 */
  it('字体四档挂 bzs-seg-2：窄栏 2×2，不再挤成 3 + 1', () => {
    const g = group(html(), '版式');
    const fontRow = g.slice(g.indexOf('>字体<'), g.indexOf('>字号<'));
    expect(fontRow).toContain('bzs-seg-wrap bzs-seg-2');
  });
});

/**
 * 调试日志（2026-11-09 发版复核）。
 *
 * 开关只管「抓」，抓到的 JSON 得有一个出口：真机上翻不到数据目录，
 * 只能靠粘贴板带出来。设置页这一行因此必须有一颗复制按钮，
 * 点了走 `debugcopy`（不再只是「写进 debug.json 就没了」）。
 */
describe('调试日志出口', () => {
  it('设置页有「复制调试数据」按钮，接的是 debugcopy', () => {
    const out = html();
    expect(out).toContain('data-act="debugcopy"');
    expect(out).toContain('复制调试数据');
  });
});

/**
 * 赞助人徽章（2026-11-09 立项，2026-11-10 换铜印胶囊）。
 *
 * 商品页承诺「使用此高级版激活码，会额外在插件中标识赞助人身份」。
 * 徽章挂在「关于」条上，只在已激活时出现——基础版不显示，
 * 免得没买的人也被打上标。
 *
 * 2026-11-10 改规则：不再是「高级版 + 赞助人」两枚并排，而是**一枚**——
 * 普通码写「高级版」，赞助人码换成「赞助人」（有昵称就写昵称）。两枚同款，
 * 铜印胶囊；基础版那枚退成中性线框，不画铜印。
 */
describe('赞助人徽章', () => {
  /** 截出「关于」组那一段：只看组内，不误判别的组 */
  function aboutGroup(out: string): string {
    const start = out.indexOf('<h3>关于</h3>');
    const next = out.indexOf('<h3>', start + 1);
    return out.slice(start, next < 0 ? undefined : next);
  }

  it('已激活 + 赞助人：只此一枚，文字换成赞助人', () => {
    entState.unlocked = true;
    entState.patron = true;
    const g = aboutGroup(html());
    expect(g).toContain('is-patron');
    expect(g).toContain('bzs-badge-seal');
    expect(g).not.toContain('高级版');
    entState.patron = false;
    entState.unlocked = false;
  });

  it('已激活的普通码：一枚「高级版」，同样带铜印', () => {
    entState.unlocked = true;
    const g = aboutGroup(html());
    expect(g).toContain('高级版');
    expect(g).toContain('bzs-badge-seal');
    expect(g).not.toContain('is-patron');
    entState.unlocked = false;
  });

  it('已激活但老码没有赞助人：不出现赞助人徽章', () => {
    entState.unlocked = true;
    const g = aboutGroup(html());
    expect(g).not.toContain('is-patron');
    entState.unlocked = false;
  });

  it('基础版即使码里带赞助人也不显示，且不画铜印', () => {
    entState.patron = true;
    const g = aboutGroup(html());
    expect(g).not.toContain('is-patron');
    expect(g).toContain('is-base');
    expect(g).not.toContain('bzs-badge-seal');
    entState.patron = false;
  });

  it('徽章带读屏文字，不挂悬停气泡', () => {
    entState.unlocked = true;
    entState.patron = true;
    entState.name = '面包';
    const g = aboutGroup(html());
    expect(g).toContain('<span class="bzs-sr-only">赞助人</span>');
    expect(g).toContain('面包');
    expect(g).not.toContain('title="赞助人"');
    entState.name = '';
    entState.patron = false;
    entState.unlocked = false;
  });

  it('昵称里的引号与尖括号照样转义', () => {
    entState.unlocked = true;
    entState.patron = true;
    entState.name = '"><b>x';
    const g = aboutGroup(html());
    /* 断言带尾字 x：2026-12-02 起品牌头里有一枚合法的 <b>bz Reader</b>，
       只查 `"><b>` 子串会被它误报；注入串是 `"><b>x`，整串必须不出现。 */
    expect(g).not.toContain('"><b>x');
    expect(g).toContain('&quot;&gt;&lt;b&gt;x');
    entState.name = '';
    entState.patron = false;
    entState.unlocked = false;
  });

  it('授权状态行：赞助人也画一枚小铜印', () => {
    entState.unlocked = true;
    entState.patron = true;
    expect(html()).toContain('bzs-licstat');
    entState.patron = false;
    entState.unlocked = false;
  });

  it('授权状态行：普通码不画铜印', () => {
    entState.unlocked = true;
    expect(html()).not.toContain('bzs-licstat');
    entState.unlocked = false;
  });
});

/**
 * 定制昵称（2026-11-09）。
 *
 * 商品页第二条承诺：想要定制昵称的人加群报名字，另签一枚带 name 的赞助人码。
 * 那枚码的徽章文字直接用昵称；没报名字的批次码仍写「赞助人」。
 */
describe('赞助人徽章 · 定制昵称', () => {
  it('赞助人 + 昵称：徽章文字换成昵称', () => {
    entState.unlocked = true;
    entState.patron = true;
    entState.name = '小明';
    const out = html();
    expect(out).toContain('is-patron');
    expect(out).toContain('>小明<');
    entState.name = '';
    entState.patron = false;
    entState.unlocked = false;
  });

  it('赞助人无昵称：徽章仍写「赞助人」', () => {
    entState.unlocked = true;
    entState.patron = true;
    const out = html();
    expect(out).toContain('>赞助人<');
    entState.patron = false;
    entState.unlocked = false;
  });

  it('普通码带昵称但没 patron：不出徽章', () => {
    entState.unlocked = true;
    entState.name = '小明';
    const out = html();
    expect(out).not.toContain('is-patron');
    entState.name = '';
    entState.unlocked = false;
  });
});

/**
 * 划线颜色（2026-11-10）
 *
 * 设置页这一行不是「一个独立的默认值」，它就是划词条上那四个色点：
 * 点过哪个，这里选中哪个；这里的改动，下次划词、双链、存知识盒都用它。
 * 所以设置页必须**看得见上次用的颜色**，并且说清楚它是同一处。
 */
describe('划线颜色 · 与划词条同一份', () => {
  const selectedPen = (out: string): string[] =>
    Array.from(out.matchAll(/class="on" data-act="setpen" data-v="(\w+)"/g)).map((m) => m[1]);

  it('上次用的颜色在设置页里亮着', () => {
    expect(selectedPen(html(false, DEFAULT_SETTINGS, 'blue'))).toEqual(['blue']);
    expect(selectedPen(html(false, DEFAULT_SETTINGS, 'green'))).toEqual(['green']);
  });

  it('同一时刻只有一个色亮着（不是四选多）', () => {
    expect(selectedPen(html(false, DEFAULT_SETTINGS, 'vermilion'))).toHaveLength(1);
  });

  /* 2026-11-17 用户定稿：设置页不再成段解释，色点自己够说明。
     语言包里的词条留着（八包 key 集合必须一致），这里只钉界面不再渲染。 */
  it('不再渲染那句解释，色点自己说明', () => {
    expect(html()).not.toContain('点划词条上的色点就会记在这里');
  });
});

/**
 * 朗读组（2026-11-14 二轮）：引擎换成三张卡，输入框不再带示例值，
 * 音色从手填改成点开选。
 */
describe('朗读组 · 三张引擎卡', () => {
  const ttsHtml = (over: Partial<typeof DEFAULT_PREFS> = {}): string =>
    viewSettings({
      prefs: { ...DEFAULT_PREFS, ...over },
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      relicense: false,
      version: '0.1.2',
    });

  it('三种出声方式都在，当前那张亮着', () => {
    const out = ttsHtml({ ttsEngine: 'local' });
    for (const id of ['online', 'local', 'system']) {
      expect(out).toContain(`data-act="ttsengine" data-v="${id}"`);
    }
    expect(out).toMatch(/class="bzs-engcard on" data-act="ttsengine" data-v="local"/);
  });

  it('选中在线才展开在线的地址、模型、密钥', () => {
    const online = ttsHtml({ ttsEngine: 'online' });
    expect(online).toContain('data-k="ttsOnline.url"');
    expect(online).toContain('data-k="ttsOnline.model"');
    expect(online).toContain('data-k="ttsOnline.apiKey"');
    expect(online).not.toContain('data-k="ttsLocal.url"');
  });

  it('输入框里没有示例值：placeholder 一个都不许有', () => {
    for (const engine of ['online', 'local', 'system'] as const) {
      const out = ttsHtml({ ttsEngine: engine });
      expect(out, engine).not.toMatch(/data-k="tts(Online|Local)\.(url|model|apiKey)"[^>]*placeholder/);
    }
  });

  it('音色是按钮（点开弹窗），不是手填输入框', () => {
    const local = ttsHtml({ ttsEngine: 'local' });
    expect(local).toContain('data-act="ttsvoices" data-v="local"');
    expect(local).not.toContain('data-k="ttsVoiceLocal"');
    const online = ttsHtml({ ttsEngine: 'online' });
    expect(online).toContain('data-act="ttsvoices" data-v="online"');
  });

  /* 2026-11-14 作者定稿：这一段不要折叠。收起来的三项每次都要多点一下才
     看得到，而它们本来就是「填一次就不动」的东西，摊开反而更短。 */
  it('本地的高级项直接摊开：模型、密钥、格式都在明面上', () => {
    const local = ttsHtml({ ttsEngine: 'local' });
    expect(local).not.toContain('bzs-adv');
    expect(local).toContain('data-k="ttsLocal.model"');
    expect(local).toContain('data-k="ttsLocal.apiKey"');
    expect(local).toContain('data-k="ttsLocalFormat"');
  });

  /* 2026-11-14：自部署提示词只给一颗复制按钮，正文不进 DOM——
     那段字是给 AI 看的，摆在设置页就是一堵墙。 */
  /* 2026-11-14：这一段用户要一直摊着，不再收进折叠 */
  it('缓存与离线直接摊开，不是折叠块', () => {
    const local = ttsHtml({ ttsEngine: 'local' });
    expect(local).toContain('class="bzs-sub"');
    expect(local).not.toContain('<summary>缓存与离线');
    expect(local).toContain('data-k="ttsCacheMB"');
  });

  it('自部署只有一颗复制按钮，页面上看不到提示词正文', () => {
    const local = ttsHtml({ ttsEngine: 'local' });
    expect(local).toContain('data-act="ttscopyprompt"');
    expect(local).not.toContain('/v1/audio/speech');
    expect(local).not.toContain('Access-Control-Allow-Origin');
    expect(local).not.toContain('data.json');
  });

  /* 2026-11-17：设置页不再摆「整本预生成」。浮条上已经有那颗按钮，
     设置里再来一个入口只是第二个开关，还多一行说明。 */
  it('不再有「整本预生成」那一行', () => {
    const local = ttsHtml({ ttsEngine: 'local' });
    expect(local).not.toContain('data-act="ttsprefetchbook"');
    expect(local).not.toContain('<label>整本预生成</label>');
  });
});

/**
 * 2026-11-17 全页重排：页内索引、组内分区、能力卡、教程位、文案撤除。
 *
 * 这一批是用户对着原型逐条定的，改回旧样子要连测试一起改。
 */
describe('设置页 · 2026-11-17 重排', () => {
  const out = (): string => html();
  /** 截出某一组（从它的 h3 或组标题行到下一个 h3） */
  function groupOf(src: string, title: string): string {
    const start = src.indexOf(`>${title}</h3>`);
    expect(start, title).toBeGreaterThan(-1);
    const next = src.indexOf('<h3>', start + 1);
    return src.slice(start, next < 0 ? undefined : next);
  }

  it('顶部不再有页内索引条：每个组自己就是一头折叠组，落点 id 都在', () => {
    const src = out();
    /* 2026-12-02：胶囊索引与两列一起退场，改成组的折叠头——组名自己
       就是入口，不再有第二套导航。 */
    expect(src).not.toContain('data-act="setjump"');
    const folds = [...src.matchAll(/data-act="setfold" data-k="([a-z]+)"/g)].map((m) => m[1]);
    expect(folds).toEqual([
      'ui',
      'layout',
      'look',
      'eink',
      'marks',
      'data',
      'pdf',
      'manga',
      'tts',
      'ai',
      'bz',
      'review',
      'home',
      'lic',
      'header',
      'keys',
    ]);
    for (const id of folds) expect(src, id).toContain(`id="bz-set-${id}"`);
  });

  it('「插件」组拆成 bz / bz review 之后，索引里没有 plugins 那颗', () => {
    const src = out();
    expect(src).not.toContain('data-act="setjump" data-k="plugins"');
    expect(src).not.toContain('id="bz-set-plugins"');
  });

  it('大组切成小分区，行数少的组保持平铺', () => {
    const src = out();
    const subs = (title: string): number => (groupOf(src, title).match(/class="bzs-sub[ "]/g) ?? []).length;
    expect(subs('版式'), '版式').toBe(2); // 文字 / 页面
    expect(subs('数据'), '数据').toBe(3); // 目录 / 备份与恢复 / 排查
    expect(subs('PDF'), 'PDF').toBe(3); // 阅读 / 导出与链接 / 扫描页识别
    expect(subs('朗读'), '朗读').toBe(3); // 连接 / 播放 / 缓存与离线
    expect(subs('AI 助手'), 'AI 助手').toBe(4); // 连接 / 模型配置 / 共享 / 问答
    expect(subs('标注'), '标注').toBe(0);
    /* 划词工具条（2026-11-29）：预览 + 八行三态，单独成一小节 */
    expect(subs('外观'), '外观').toBe(1);
    expect(subs('授权'), '授权').toBe(0);
  });

  it('扫描页识别并进 PDF：识别方式与密钥都在 PDF 组里', () => {
    const pdf = groupOf(out(), 'PDF');
    for (const k of ['pdfOcrEngine', 'pdfOcr.apiKey', 'pdfOcrProbe']) {
      expect(pdf, k).toContain(k === 'pdfOcrProbe' ? 'data-act="ocrtest"' : `data-k="${k}"`);
    }
  });

  it('PDF 与 AI 的标题右侧各有一颗「看教程」', () => {
    const src = out();
    expect(groupOf(src, 'PDF')).toContain('data-act="pdftut"');
    expect(groupOf(src, 'AI 助手')).toContain('data-act="aichattut"');
    expect(groupOf(src, '朗读')).toContain('data-act="ttstut"');
  });

  it('说明文字不再成段出现（用户圈掉的十处）', () => {
    const src = out();
    for (const line of [
      '识别走自己这一套 OCR 配置',
      '发一张内置小测试图',
      '扫描页没有文字层',
      '分别测问答与检索',
      '开启后问全书只检索读到的地方',
      '只对重新打开的书生效',
      '划完字自动把链接放进剪贴板',
      '写进笔记的链接后面那截字',
      '把这一页的图 POST 过去',
      '点划词条上的色点',
    ]) {
      expect(src, line).not.toContain(line);
    }
  });

  it('OCR 密钥改名为「密钥」', () => {
    const src = out();
    expect(src).not.toContain('OCR 密钥');
    expect(src).toContain('data-k="pdfOcr.apiKey"');
  });

  it('OCR 回退提示还在，只是一行小字', () => {
    const src = html(false, {
      ...DEFAULT_SETTINGS,
      pdfOcr: { ...DEFAULT_SETTINGS.pdfOcr, engine: 'http', url: '' },
    });
    expect(src).toContain('还没填服务地址');
  });

  it('没装时六张卡：bz 状态卡、剪藏本、AI 知识库、bz review 状态卡、bz home 状态卡与灵动岛', () => {
    const src = out();
    expect((src.match(/class="bzs-cap[ "]/g) ?? []).length).toBe(6);
    expect(src).toContain('bzs-capchip');
    /* 状态徽章是词，不是句子：长句单独一行（渲染成卡片里的 <p>） */
    expect(groupOf(src, 'bz')).toMatch(/<p>[^<]+<\/p>/);
  });

  it('都启用后七张卡：bz、剪藏本、AI 知识库、bz review、内嵌复习、bz home、灵动岛', () => {
    const src = viewSettings({
      prefs: DEFAULT_PREFS,
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
      bz: { state: 'enabled', ok: true, version: '1.44.6', model: '', entry: true, notes: true },
      review: { state: 'enabled', embed: true },
      home: { state: 'enabled', version: '0.2.1', island: true },
    });
    expect((src.match(/class="bzs-cap[ "]/g) ?? []).length).toBe(7);
    expect(groupOf(src, 'bz')).toContain('剪藏本');
    expect(groupOf(src, 'bz')).toContain('AI 知识库');
    expect(groupOf(src, 'bz review')).toContain('书架内显示复习');
    expect(groupOf(src, 'bz home')).toContain('data-act="homeisland"');
  });

  it('阅读页图标 16 行改双列容器', () => {
    const src = out();
    expect(src).toContain('class="bzs-icrows"');
    expect((src.match(/class="bzs-icrow"/g) ?? []).length).toBe(16);
  });

  it('语言与强调色这两行标签独占一行（9 档 / 8 档）', () => {
    const src = out();
    /* 2026-11-23 +6：导出与复制各三行（选模板 / 自定义框 / 预览）
       都走 is-stack 整宽排——计数从 2 抬到 8，原来的语言与强调色两行仍在。 */
    expect((src.match(/class="bzs-setrow is-stack"/g) ?? []).length).toBe(8);
  });

  it('标注组里有两套对称的双链模板 UI：导出四档 + 复制四档 + 各自的变量与预览', () => {
    const src = out();
    expect(src).toContain('data-act="setlinktpl" data-v="simple"');
    expect(src).toContain('data-act="setlinktpl" data-v="quote"');
    expect(src).toContain('data-act="setlinktpl" data-v="detail"');
    expect(src).toContain('data-act="setlinktpl" data-v="custom"');
    expect(src).toContain('data-linktpl-preview');
    expect(src).toContain('data-role="setting" data-k="exportTemplateCustom"');
    expect(src).toContain('data-act="setcopytpl" data-v="simple"');
    expect(src).toContain('data-act="setcopytpl" data-v="quote"');
    expect(src).toContain('data-act="setcopytpl" data-v="detail"');
    expect(src).toContain('data-act="setcopytpl" data-v="custom"');
    expect(src).toContain('data-copytpl-preview');
    expect(src).toContain('data-role="setting" data-k="copyTemplateCustom"');
    expect(src).not.toContain('data-k="aliasTemplate"');
    /* 复制也能多行、能写 callout，变量按钮与导出一样要有 {双链} */
    expect(src).toContain('data-target="copyTemplateCustom" data-v="{双链}"');
    expect(src).toContain('data-act="insertvar"');
  });
});

/**
 * 「bz」「bz review」两组的三种状态（2026-11-21 起 bz Review；
 * 2026-11-22 起下载与功能并组）。
 *
 * 每组第一张卡是状态卡：没装 →「安装」；装了没启用 →「启用」；
 * 已启用 → 只留状态与教程。功能卡跟在状态卡后面，同组可见。
 */
describe('设置页 · 插件组三态', () => {
  type State = 'enabled' | 'disabled' | 'missing';
  /** 截出某一组（从它的 h3 到下一个 h3） */
  function groupOf(src: string, title: string): string {
    const start = src.indexOf(`>${title}</h3>`);
    expect(start, title).toBeGreaterThan(-1);
    const next = src.indexOf('<h3>', start + 1);
    return src.slice(start, next < 0 ? undefined : next);
  }
  const pluginHtml = (bz: State, review: State, embed = false, home: State = 'missing', island = false): string =>
    viewSettings({
      prefs: DEFAULT_PREFS,
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
      bz: { state: bz, ok: bz === 'enabled', version: '1.44.6', model: '', entry: true, notes: true },
      review: { state: review, embed },
      home: { state: home, version: '0.2.1', island },
    });

  it('bz 未安装：徽章「未安装」+「去 GitHub 下载」，不给启用', () => {
    const src = pluginHtml('missing', 'missing');
    expect(src).toContain('data-act="bzgithub"');
    expect(src).not.toContain('data-act="bzenable"');
  });

  it('bz 已安装未启用：徽章写明未启用 +「启用」按钮，不再给安装', () => {
    const src = pluginHtml('disabled', 'missing');
    expect(src).toContain('已安装 · 未启用');
    expect(src).toContain('data-act="bzenable"');
    expect(src).not.toContain('data-act="bzgithub"');
  });

  it('bz 已启用：两颗按钮都不出现，版本号看得见', () => {
    const src = pluginHtml('enabled', 'missing');
    expect(src).toContain('已启用');
    expect(src).toContain('v1.44.6');
    expect(src).not.toContain('data-act="bzgithub"');
    expect(src).not.toContain('data-act="bzenable"');
  });

  it('bz Review 未安装：徽章「未安装」+ 市场与 GitHub 两颗入口', () => {
    const src = pluginHtml('missing', 'missing');
    expect(src).toContain('未安装');
    expect(src).toContain('data-act="reviewmarket"');
    expect(src).toContain('data-act="reviewgithub"');
    expect(src).not.toContain('data-act="reviewenable"');
  });

  it('bz Review 已安装未启用：徽章写明未启用 +「启用」按钮，不再给安装', () => {
    const src = pluginHtml('missing', 'disabled');
    expect(src).toContain('已安装 · 未启用');
    expect(src).toContain('data-act="reviewenable"');
    expect(src).not.toContain('data-act="reviewmarket"');
    expect(src).not.toContain('data-act="reviewgithub"');
  });

  it('bz Review 已启用：两颗按钮都不出现', () => {
    const src = pluginHtml('missing', 'enabled', true);
    expect(src).toContain('已启用');
    expect(src).not.toContain('data-act="reviewmarket"');
    expect(src).not.toContain('data-act="reviewgithub"');
    expect(src).not.toContain('data-act="reviewenable"');
  });

  it('缺省（没探测）两张卡都按未安装画，不白屏', () => {
    expect(html()).toContain('data-act="bzgithub"');
    expect(html()).toContain('data-act="reviewmarket"');
    expect(html()).toContain('data-act="reviewgithub"');
  });

  it('bz 卡在 bz 组里、review 卡在 bz review 组里', () => {
    const src = pluginHtml('missing', 'missing');
    const bz = groupOf(src, 'bz');
    const review = groupOf(src, 'bz review');
    expect(bz).toContain('data-act="bzgithub"');
    expect(review).toContain('data-act="reviewmarket"');
    expect(review).toContain('data-act="reviewgithub"');
  });

  /* 2026-12-21：和 PDF / 漫画 / 朗读 / AI 助手四组保持一致——「看教程」挂组头，
     收起时也看得见；组内状态卡不再重复一颗。 */
  it('三个插件组的「看教程」挂在组头（收起时可见），组内不重复', () => {
    const src = pluginHtml('enabled', 'enabled', true, 'enabled', true);
    for (const [title, act] of [
      ['bz', 'bztut'],
      ['bz review', 'reviewtut'],
      ['bz home', 'hometut'],
    ] as const) {
      const g = groupOf(src, title);
      const head = g.slice(0, g.indexOf('bzs-foldbody'));
      expect(head, title).toContain(`data-act="${act}"`);
      expect((g.match(new RegExp(`data-act="${act}"`, 'g')) ?? []).length, title).toBe(1);
    }
  });

  /* 2026-11-22：没装 bz 时功能卡留在原位、灰着，整卡可点——点了滚回本组
     顶部的安装卡（bzjump），不再把人送到另一个组。 */
  it('没装 bz：剪藏本 / AI 知识库灰着可点，点回本组安装卡', () => {
    const src = pluginHtml('missing', 'missing');
    const bz = groupOf(src, 'bz');
    expect((bz.match(/data-act="bzjump"/g) ?? []).length).toBe(2);
    expect(bz).not.toContain('data-k="clipBook"');
  });

  it('装了 bz：功能卡不再挂跳转，剪藏本开关回来', () => {
    const bz = groupOf(pluginHtml('enabled', 'missing'), 'bz');
    expect(bz).not.toContain('data-act="bzjump"');
    /* 基础版是解锁按钮、高级版是开关，两档都算「开关位回来了」 */
    expect(bz).toMatch(/data-(k|mode)="clipBook"/);
  });

  /* 内嵌复习做成能力卡，和 bz 组的剪藏本同一套边框；位置在 bz review
     状态卡下面，不在「界面」组。 */
  it('内嵌复习卡在 bz review 组、状态卡下面，不在「界面」组', () => {
    const src = pluginHtml('missing', 'enabled', true);
    const review = groupOf(src, 'bz review');
    const ui = groupOf(src, '界面');
    expect(review).toContain('data-k="embedReview"');
    expect(review).toContain('<b>书架内显示复习</b>');
    expect(ui).not.toContain('data-k="embedReview"');
    expect(review.indexOf('data-k="embedReview"')).toBeGreaterThan(review.indexOf('reviewtut'));
  });

  it('内嵌复习卡打开后带「已开启」徽章与 is-on', () => {
    const on = viewSettings({
      prefs: DEFAULT_PREFS,
      settings: { ...DEFAULT_SETTINGS, embedReview: true },
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
      bz: { state: 'missing', ok: false, version: '', model: '', entry: false, notes: false },
      review: { state: 'enabled', embed: true },
    });
    const review = groupOf(on, 'bz review');
    expect(review).toContain('已开启');
    expect(review).toContain('class="bzs-cap is-on"');
  });

  it('bz Review 没启用 / 不支持嵌入时不画那颗开关', () => {
    for (const [state, embed] of [
      ['missing', true],
      ['disabled', true],
      ['enabled', false],
    ] as const) {
      const src = pluginHtml('missing', state, embed);
      expect(src, `${state}/${embed}`).not.toContain('data-k="embedReview"');
    }
  });
});

/**
 * 「bz home」组（2026-12-14）：排在 bz review 下面。
 *
 * 三种状态与 bz review 同一套：没装给市场 + GitHub，装了没启用给启用，
 * 启用后只留状态、版本号与教程。功能卡讲灵动岛，只有已启用且版本支持
 * 打开设置时才给按钮。
 */
describe('设置页 · bz home 组', () => {
  type State = 'enabled' | 'disabled' | 'missing';
  function groupOf(src: string, title: string): string {
    const start = src.indexOf(`>${title}</h3>`);
    expect(start, title).toBeGreaterThan(-1);
    const next = src.indexOf('<h3>', start + 1);
    return src.slice(start, next < 0 ? undefined : next);
  }
  const render = (home: State, island = false): string =>
    viewSettings({
      prefs: DEFAULT_PREFS,
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
      bz: { state: 'missing', ok: false, version: '', model: '', entry: false, notes: false },
      review: { state: 'missing', embed: false },
      home: { state: home, version: '0.2.1', island },
    });

  it('未安装：市场与 GitHub 两颗入口，不给启用', () => {
    const home = groupOf(render('missing'), 'bz home');
    expect(home).toContain('data-act="homemarket"');
    expect(home).toContain('data-act="homegithub"');
    expect(home).not.toContain('data-act="homeenable"');
    expect(home).toContain('data-act="hometut"');
  });

  it('已安装未启用：写明未启用 + 启用按钮，不再给安装', () => {
    const home = groupOf(render('disabled'), 'bz home');
    expect(home).toContain('已安装 · 未启用');
    expect(home).toContain('data-act="homeenable"');
    expect(home).not.toContain('data-act="homemarket"');
    expect(home).not.toContain('data-act="homegithub"');
  });

  it('已启用：不再出现安装 / 启用按钮，版本号看得见', () => {
    const home = groupOf(render('enabled'), 'bz home');
    expect(home).toContain('已启用');
    expect(home).toContain('v0.2.1');
    expect(home).not.toContain('data-act="homeenable"');
    expect(home).not.toContain('data-act="homemarket"');
    expect(home).not.toContain('data-act="homegithub"');
  });

  it('已启用且支持打开设置：功能卡给「打开上岛设置」', () => {
    const home = groupOf(render('enabled', true), 'bz home');
    expect(home).toContain('data-act="homeisland"');
    expect(home).not.toContain('data-act="homejump"');
  });

  it('已启用但版本不支持：不摆点了没反应的按钮', () => {
    const home = groupOf(render('enabled', false), 'bz home');
    expect(home).not.toContain('data-act="homeisland"');
  });

  it('没启用时功能卡灰着可点，点回本组顶部', () => {
    for (const state of ['missing', 'disabled'] as const) {
      const home = groupOf(render(state), 'bz home');
      expect(home, state).toContain('data-act="homejump"');
      expect(home, state).not.toContain('data-act="homeisland"');
    }
  });

  it('bz home 组紧挨在 bz review 下面，授权上面', () => {
    const src = render('missing');
    const reviewAt = src.indexOf('<h3>bz review</h3>');
    const homeAt = src.indexOf('<h3>bz home</h3>');
    const licAt = src.indexOf('<h3>授权</h3>');
    expect(reviewAt).toBeGreaterThan(-1);
    expect(homeAt).toBeGreaterThan(reviewAt);
    expect(licAt).toBeGreaterThan(homeAt);
    expect(src).toContain('id="bz-set-home"');
    expect(src).toContain('data-act="setfold" data-k="home"');
  });
});

/**
 * 划线排序（2026-11-26）。
 *
 * 群友反馈标注列表按添加时间排很乱；设置里加两档，默认「按时间」
 * 等于升级前的行为。这一项住在阅读偏好里，桌面 / 手机各存一份。
 */
describe('划线排序设置项', () => {
  const render = (markSort: 'time' | 'text'): string =>
    viewSettings({
      prefs: { ...DEFAULT_PREFS, markSort },
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
    });

  it('标注组里两档都在，走 prefs 的 setpref 通道', () => {
    const out = render('time');
    expect(out).toContain('data-act="setpref" data-k="markSort" data-v="time"');
    expect(out).toContain('data-act="setpref" data-k="markSort" data-v="text"');
  });

  it('选中态跟着偏好走', () => {
    expect(render('time')).toContain('class="on" data-act="setpref" data-k="markSort" data-v="time"');
    expect(render('text')).toContain('class="on" data-act="setpref" data-k="markSort" data-v="text"');
  });
});

/**
 * 划词工具条自定义（2026-11-29，QQ 群反馈）。
 *
 * 设置页只画当前设备那一份：两端都没有「颗数」设置，手机固定露三颗。
 * 预览直接用生产渲染函数，所以「关闭」的项在设置里也看不见——所见即所得。
 */
describe('划词工具条自定义设置项', () => {
  const view = (prefs = DEFAULT_PREFS, mobile = false): string =>
    viewSettings({
      prefs,
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.0.0',
      mobile,
    });

  it('外观组里多出一小节，八颗动作各一行，带三态 / 上下移 / 恢复默认', () => {
    const out = view();
      for (const act of ['idea', 'quote', 'review', 'ai', 'term', 'passage', 'bilink', 'copy']) {
      expect(out, act).toContain(`data-k="${act}"`);
    }
    expect(out).toContain('data-act="tbslot"');
    expect(out).toContain('data-act="tbmove"');
    expect(out).toContain('data-act="tbreset"');
  });

  it('两端都没有「条上最多几颗」（手机固定三颗，2026-11-29 定稿）', () => {
    expect(view(DEFAULT_PREFS, false)).not.toContain('data-act="tbmax"');
    expect(view(DEFAULT_PREFS, true)).not.toContain('data-act="tbmax"');
  });

  it('手机端每行只有「条上 / 关闭」两态，不显示「⋯」', () => {
    const mobileOut = view(DEFAULT_PREFS, true);
    expect(mobileOut).toContain('data-v="bar"');
    expect(mobileOut).toContain('data-v="off"');
    expect(mobileOut).not.toContain('data-v="more"');
    /* 桌面三态照旧 */
    expect(view(DEFAULT_PREFS, false)).toContain('data-v="more"');
  });

  it('预览条读的是这份布局：换顺序、关复习都反映出来', () => {
    const prefs = {
      ...DEFAULT_PREFS,
      toolbar: {
        ...DEFAULT_PREFS.toolbar,
        order: ['copy', 'idea', 'quote', 'review', 'ai', 'term', 'passage', 'bilink'] as const,
        slots: { review: 'off' as const },
      },
    };
    const out = view(prefs);
    const start = out.indexOf('data-role="tbprev"');
    const end = out.indexOf('class="bzs-tbrows"');
    expect(start).toBeGreaterThan(-1);
    const prev = out.slice(start, end);
    /* 第一颗业务按钮是复制；复习被关掉，预览里一个 selreview 都不留 */
    const first = prev.match(/data-act="(sel(?!pen)\w+)"/)?.[1];
    expect(first).toBe('selcopy');
    expect(prev).not.toContain('selreview');
  });

  it('关闭的项在清单里仍留着（还能改回来），只是预览里不画', () => {
    const prefs = {
      ...DEFAULT_PREFS,
      toolbar: { ...DEFAULT_PREFS.toolbar, slots: { review: 'off' as const } },
    };
    const out = view(prefs);
    expect(out).toContain('data-k="review"');
    expect(out).toContain('class="on" data-act="tbslot" data-k="review" data-v="off"');
  });
});
