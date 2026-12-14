/* ============================================================
 * bz-reader · 对外链接（core/links.ts）
 *
 * 视频教程散在两处：设置页顶部的关于条、侧栏 AI 页签的「观看视频
 * 教程」。两处看的不是同一期——关于条给还没装的人看推荐向的介绍，
 * 侧栏讲的是索引怎么建——所以各留一个常量。共用一个的话，换其中
 * 一处就会顺手改掉另一处。
 *
 * 地址放这里而不是任一侧，是因为渲染层不能反向依赖动作层（会绕成
 * 环）——两边都只认这里的常量。
 *
 * 2026-12-01 起又加一层：推荐向那期按界面语言分去处，只有简体中文去
 * B 站，其余语言去各自的 YouTube 合集，统一走 `videoTutorialUrl()`。
 * ============================================================ */
import { requestUrl } from 'obsidian';
import type { Locale } from '../i18n';

/**
 * 设置页关于条与 README 顶部共用的推荐向视频。
 *
 * README 是 markdown，抄不了这个常量——`tests/readme-links.test.ts`
 * 盯着两份是否一致，换视频记得一起改。
 *
 * 2026-12-01 起这个地址只服务简体中文；其余语言走 `videoTutorialUrl()`。
 */
export const VIDEO_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1tK4E6KE1B';

/**
 * 繁体中文：YouTube 中文合集（2026-12-01 建）。
 *
 * 台湾 / 香港用户不逛 B 站、也常用不了它，但看中文讲解没问题，所以
 * 他们的「视频教程」落到同一批片子的中文合集上，而不是英文那条。
 */
export const VIDEO_TUTORIAL_URL_TW = 'https://www.youtube.com/playlist?list=PLFpTGWaivSN4';

/**
 * 其他语言：YouTube 英文合集（2026-12-01 建）。
 *
 * 总览 + 每期功能一条，观众点进去能连着看完，比单条视频更适合当入口。
 */
export const VIDEO_TUTORIAL_URL_EN = 'https://www.youtube.com/playlist?list=PLHVZaKk9QgXA';

/**
 * 按界面语言取「视频教程」地址（2026-12-01 作者定）。
 *
 * 只有简体中文去 B 站，其余语言一律去 YouTube 合集：繁体走中文合集，
 * 其他语言走英文合集。B 站在墙外用不了、YouTube 在墙内用不了，这条
 * 线只能按语言分，不猜地区。
 */
export function videoTutorialUrl(lang: Locale): string {
  if (lang === 'zh') return VIDEO_TUTORIAL_URL;
  if (lang === 'zh-TW') return VIDEO_TUTORIAL_URL_TW;
  return VIDEO_TUTORIAL_URL_EN;
}

/**
 * 侧栏 AI 页签「观看视频教程」专用：那一期讲 AI 知识库怎么建。
 * 与设置页的推荐向视频不是同一条，别合并回去。
 */
export const AI_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1bR4s6dEjH';

/**
 * 设置页 bz 卡「看教程」：同一支视频的第 **2P**（`?p=2`），
 * 第 1P 是推荐向总览。p 参数是这条链接唯一的作用，别删。
 */
export const BZ_INSTALL_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1vNsZ6pE7i/?p=2';

/**
 * bz 的下载页（2026-11-22）：只在「一键安装」失败时兜底打开，平时用户
 * 不用自己去找。GitHub 主线路、码云备份路线，两条都指 latest。
 */
export const BZ_DOWNLOAD_URL = 'https://github.com/yeshimei/bz/releases/latest';
export const BZ_DOWNLOAD_MIRROR = 'https://gitee.com/ntbl/bz/releases/latest';

/**
 * 剪藏本的教程（bz 组里那颗「看教程」）：讲剪藏成书怎么开、怎么同步。
 *
 * 动作层仍留着「空串就只提示一句」的兜底——这条地址要是哪天被下线，
 * 退化成提示也比打开一条不相干的视频强。
 */
export const CLIP_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1h3WB6XEL4';

/**
 * 朗读 / 听书的教程（2026-11-14）：三种引擎怎么配、预生成怎么用、
 * 离线包怎么拷进手机。
 *
 * 两个入口共用这一条——设置页朗读组标题右侧的「看教程」，以及高级版
 * 对照表「朗读与听书」那一段标题后面的「看教程」。它们讲的是同一件事，
 * 分成两条只会在换视频时漏改一处。
 */
export const TTS_TUTORIAL_URL = 'https://www.bilibili.com/video/BV17psV6wEP7';

/**
 * 漫画模式的教程（2026-11-26）：作者新发的一期（86 秒），讲 CBZ 怎么打开、
 * 右到左怎么翻、跨页怎么拆合、逐格怎么读。
 *
 * 两个入口共用这一条——设置页漫画组标题右侧的「看教程」，以及高级版
 * 对照表「漫画」那一段标题后面的「看教程」。与听书同一套：整段一起讲，
 * 不落到某一行。
 */
export const MANGA_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1Cb1cz3Ebh';

/**
 * bz Review 的教程（2026-11-17）：占位——插件本周上架，教程地址待定。
 * 空串时按钮只弹一句「教程整理中」，不去打开不相干的视频（指错比没有更糟）。
 */
export const REVIEW_TUTORIAL_URL = '';

/**
 * bz Review 的下载地址（2026-11-20）：从 GitHub Release 页面直接下载三件套，
 * 码云作备份路线（GitHub 连不上时兜底）。两条都指向 latest，版本随发布自动跟进。
 * Release 页里下 main.js / manifest.json / styles.css 三个文件放进插件目录。
 */
export const REVIEW_DOWNLOAD_URL =
  'https://github.com/yeshimei/bz-review/releases/latest';
export const REVIEW_DOWNLOAD_MIRROR =
  'https://gitee.com/ntbl/bz-review/releases/latest';

/**
 * bz home 的下载地址与教程（2026-12-14）。
 *
 * bz home 也在官方插件市场里；GitHub 主线路、码云备份给市场里搜不到的人。
 * 教程与 bz home 自己的关于页共用同一支 B 站视频（地址取自 bz home 项目，
 * 不另外记一份，换视频时只改那里）。
 */
export const HOME_DOWNLOAD_URL = 'https://github.com/yeshimei/bz-home/releases/latest';
export const HOME_DOWNLOAD_MIRROR = 'https://gitee.com/ntbl/bz-home/releases/latest';
export const HOME_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1wkC4zrE7Z';

/**
 * PDF 组的教程（2026-11-17）：占位，等专门讲 PDF 那期。
 * 空串时按钮只弹一句「教程整理中」。**不要**拿推荐向总览顶上——
 * 那条讲的是整体介绍，点进去找不到翻页 / 批注 / 扫描页识别怎么配。
 */
export const PDF_TUTORIAL_URL = '';

/**
 * AI 助手的教程（2026-11-17）：与 AI_TUTORIAL_URL 不是同一条——
 * 那条讲的是知识库索引怎么建，这一条讲自己的接口地址 / 模型 / 密钥怎么填。
 *
 * 地址 2026-11-17 由作者给定（BV1BNsz6zEBx），设置页 AI 组标题右侧那颗
 * 「看教程」指向它。
 */
export const AI_CHAT_TUTORIAL_URL = 'https://www.bilibili.com/video/BV1BNsz6zEBx';

/**
 * 用系统浏览器打开外链。
 *
 * 桌面端优先走 Electron 的 `shell.openExternal`：Obsidian 对 `window.open`
 * 的拦截在个别版本 / 配置下会被吞掉，点了像没反应（2026-11-18 真机：
 * 「去购买」点了不弹浏览器）。非桌面端 / 取不到 electron 时退回 `window.open`。
 */
export function openExternalUrl(url: string): void {
  if (!url) return;
  try {
    const req = (window as unknown as { require?: (m: string) => unknown }).require;
    const electron = req?.('electron') as
      | { shell?: { openExternal?: (u: string) => Promise<void> | void } }
      | undefined;
    if (electron?.shell?.openExternal) {
      void electron.shell.openExternal(url);
      return;
    }
  } catch {
    /* 移动端 / 拿不到 electron：走下面的兜底 */
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * 打开下载页：GitHub 主线路，连不通自动切码云备份（2026-11-20）。
 *
 * 国内 GitHub 裸网常连不上，但把两条线都摆给用户会让人迷惑「该点哪个」。
 * 这里先用一个短超时的 requestUrl 探测 GitHub Release 通不通：通就开 GitHub，
 * 不通（超时 / 报错 / 非 2xx）静默切码云。整个过程对用户就是「点一下就开浏览器」。
 * 探测用 requestUrl（走宿主网络栈、免 CORS），requestUrl 无中止能力，用 race 兜超时。
 */
export async function openDownloadWithFallback(primary: string, mirror: string): Promise<void> {
  const timeoutMs = 5000;
  let ok = false;
  try {
    const probe = requestUrl({ url: primary, method: 'HEAD', throw: false });
    let timer: number | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('probe timeout')), timeoutMs);
    });
    try {
      const res = await Promise.race([probe, timeout]);
      ok = Number(res.status) >= 200 && Number(res.status) < 400;
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
    }
  } catch {
    ok = false;
  }
  openExternalUrl(ok ? primary : mirror);
}
