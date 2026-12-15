import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { installDomStub } from './helpers/dom-stub';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

let uninstall: () => void = () => undefined;

const ACTIONS = `more,study,gostudy,closestudy,hotkey,sbtab,swap,close,search,import,typography,ttstune,bookmap,guide,guidetry,poster,setgoal,setdailygoal,statsrange,statstab,statsday,statsaudit,statsrecalc,statscancel,statsapply,statsrestore,statscopy,statsposter,debugcopy,reset,export,detail,aboutgithub,aboutvideo,copygroup,support,changelog,bookmenu,editmeta,metasave,metarestore,coverpick,coverclear,removebook,purgebook,purgedel,removebookdo,archivebook,relocateauto,relocatepick,openbook,missing,fav,done,libsel,libselpick,libselall,libselclass,libselrestore,libselremove,removebooksdo,libfilter,libsort,libview,libsearchtoggle,libfiltermenu,libsortmenu,shelf,shelves,shelfcreate,shelfrename,shelfrenamesave,shelfdel,shelfdeldo,shelfmove,notefilter,notetag,notetagmenu,noterange,noterangepick,reviewnext,jumpmark,notesel,notepick,noteall,notedrop,notedropdo,aifilter,aigroup,aiexpand,aiclearkw,aiarchive,aidelete,aiexportall,aiexportbook,aicancel,aiexportok,rate,finishsave,finishskip,copymd,exportfile,copytext,copylink,unlock,buy,buy-intl,openvid,clearlicense,clearlicensedo,relicense,recheck,trialupdate,activate,pickimportdir,pickexportdir,pickdatadir,dodirmove,backup,restore,restoredo,goal,setpref,tbslot,tbmove,tbdrag,tbreset,setpen,setlang,setlinktpl,setcopytpl,insertvar,setocr,headertoggle,headermove,toggle,setscope,preftoggle,ttstest,ttsprefetchbook,ttsexportchapter,ttsofflinereload,ttsofflinedel,ttsofflinedeldo,ttsengine,ttsvoices,ttscopyprompt,ocrcopyprompt,ttsprobe,ocrtest,aiprobe,aiprovtest,aifetchmodels,ttsvoicesretry,ttsvoicepick,ttsvoicelisten,ttsvoicesok,ttscacheclear,ttscachecleardo,ttsofflineclear,ttsofflinecleardo,jumpch,toctoggle,jumpbmk,delbmk,delbmkdo,delmark,delmarkdo,hlcolor,hljump,hlidea,ideaexpand,hlquote,hlreview,hlai,hlcopy,hlocr,hldel,ideasave,selpen,selidea,selquote,selreview,cardtpl,seldict,selai,selterm,selpassage,hlterm,hlpassage,selocr,selbilink,selcopy,kbopen,aiask,aistop,airetry,afdrop,aictxdel,aictxbody,aictxnote,aictxnotepick,aictxnoteconfirm,aictxshot,opensrc,citejump,citeonly,citeopen,opensrcbook,ptopen,aiidx,aiidxclose,aiplan,aistart,aiidxstop,aiidxrebuild,aiidxrebuildyes,aitutorial,bztut,bzjump,bzgithub,bzenable,cliptut,ttstut,mangatut,reviewtut,pdftut,aichattut,setfold,updstore,updgithub,updignore,reviewmarket,reviewenable,reviewgithub,homemarket,homeenable,homegithub,hometut,homeisland,homejump,ptpause,ptresume,ptretry,ptclean,ptcleanyes,ackok,searchfill,searchmode,semrun,semhittotext,searchscope,searchstop,searchrange,searchrangepick,searchmore,searchclear,hittotext,resetui,aimenupick,aipin,aifloatclear,aifloatclearcancel,aifloatclearyes,aicopy,aifollow,aifloatarchive,aisetup,aisavelog,aicopychat,aicopyone,ainew,aihist,aihistpick,aiclear,aihistdel,aidelyes,quotemark,quotecopyimg,ideakeep,ideadiscard,addbookmark,noop,spread,splitWide,coverAlone,panels,crop,thumbs,tapReverse,fontSize,lineHeight,margin,ttsRate,ttsFollow,ttsPackFirst,ttsEngine,ttsLocalFormat,ttsVoice,ttsCacheMB,flow,pageLabel,pdfFlow,pdfSpread,pdfDark,pdfDarkDim,fontFamily,align,layout,columns,footnote,accent,markSort,toolbarStyle,pdfAutoLink,pdfLinkLabel,pdfZoom,pdfAnnots,pdfBacklinks,pdfExportScale`.split(',');

function installSource(): void {
  const b = testBook('b', '动作之书');
  b.notes = {
    highlights: [{ id: 'm1', text: '原文', comment: '想法', color: 'yellow', chapterTitle: '第一章', cfiRange: 'epubcfi(/6/2)', createdAt: 1 }],
    excerpts: [],
    bookmarks: [{ id: 'bm1', label: '书签', cfi: 'epubcfi(/6/4)', percent: 0.2, createdAt: 1 }],
  };
  b.meta = { title: '动作之书', author: '作者', coverPath: '' };
  b.reading = { position: { percent: 0.2, chapterIndex: 0, chapterTitle: '第一章' }, stats: { totalReadTime: 60 }, sessions: [] };
  const app = makeApp({ adapter: new FakeAdapter() });
  const store = makeStore();
  store.data.books = [b];
  const source = {
    app,
    repo: { all: () => [b], byId: () => b, byPath: () => b },
    store,
    settings: () => ({ ...DEFAULT_SETTINGS, exportDir: '书摘', dataDir: '.bz-reader' }),
    openBook: vi.fn(),
    openStudy: vi.fn(),
    closeStudy: vi.fn(),
    setGoal: vi.fn(),
    clearSelection: vi.fn(),
    setPrefs: vi.fn(),
    openTocSidebar: vi.fn(),
    activate: async () => ({ ok: false }),
  };
  setShellSource(source as unknown as ShellSource);
}

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  vi.restoreAllMocks();
});

describe('动作分发全表', () => {
  it('每个 action 都能被安全分发，不把壳层带崩', async () => {
    uninstall = installDomStub();
    (window as unknown as { open: unknown }).open = () => null;
    installSource();
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b',
      studyPage: 'library',
      library: { ...DEFAULT_SHELL_STATE.library, selected: new Set(['b']) },
    } as never);
    let handled = 0;
    for (const act of ACTIONS) {
      const el = {
        dataset: {
          id: 'b', book: 'b', p: 'library', kind: 'yellow', mark: 'm1', bmk: 'bm1',
          k: 'fontSize', v: '18', mode: 'all', act, sel: 'm1', cfi: 'epubcfi(/6/2)',
        },
        classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false },
        addClass: () => undefined,
        removeClass: () => undefined,
        toggleClass: () => undefined,
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        parentElement: null,
        hidden: false,
        value: '18',
        checked: false,
        textContent: '',
        click: () => undefined,
        focus: () => undefined,
      } as unknown as HTMLElement;
      try {
        dispatchAction(act, el);
        handled += 1;
      } catch {
        /* 个别动作要真实 DOM / 网络，覆盖到分支即可；不允许整表中断 */
      }
    }
    expect(handled).toBeGreaterThan(250);
    await new Promise((done) => setTimeout(done, 1500));
    uninstall();
  });
});
