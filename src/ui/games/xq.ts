import { newSeed } from '../../core/seed';
import { esc } from '../esc';
import type { Ctx } from '../app';
import { sfxCapture, sfxClack, sfxLose, sfxStep, sfxWin } from '../sfx';
import { clearOver, showOver, totLine } from './overbox';
import { recordOnce, recText } from '../record';
import { pseat } from './seat';
import { availFor, makeFit } from './fit';
import { PIECE_TXT, START, colorOf, idx, legalMoves, typeOf } from '../../games/xiangqi/engine';

let xsel = -1;
/** 增量渲染缓存：.xq 骨架、90 个格子节点、上一局的 Session（换了局要重建） */
let xqEl: HTMLElement | null = null;
let xqCells: HTMLElement[] = [];
let xqSess: any = null;
let tapFnX: (i: number) => void = () => {};
/** 棋谱是否摊开：默认摊开（象棋不带记谱等于走完就忘），但收起后必须记得住，
 *  否则每走一步重绘又自己弹回来，那个「▾」点了跟没点一样 */
// 棋谱默认收起：一展开就是几百像素，小屏和横屏会被顶出屏幕外，棋盘之外的内容全要滚
/* 手机竖屏棋谱默认展开：象棋盘在竖屏只占屏幕中段，下面空着一大片，
   把中文记谱铺在那儿既填空又能复盘；横屏和桌面默认收起，别挤棋盘。 */
/* 默认摊开只在「竖屏且够高」时：320×568 这类小屏摊着记谱，棋盘被挤到只剩一百来像素，
   底栏直接顶出屏幕（点不到悔棋/聊天）。矮屏先收起，想看得点一下「棋谱 ▸」。 */
let notesOpen = typeof window !== 'undefined' && window.innerWidth > 560 && window.innerHeight >= 700;
let lastQid = -1;
/** 上一帧渲染的是哪一局：重开一局 Session 会换新对象，借此清掉已选中的棋子 */
let lastSession: any = null;

/** 象棋棋盘底纹：横 10 线、竖 9 线（河界处中间断开）、两座九宫的斜线。
 *  坐标用 0..9 / 0..10 并整体偏移半格，让线正好落在格心，棋子才坐在交叉点上。 */
function gridSvg() {
  const off = 0.5;
  const L: string[] = [];
  for (let y = 0; y < 10; y++) L.push(`<line x1="${off}" y1="${y + off}" x2="${8 + off}" y2="${y + off}" />`);
  for (let x = 0; x < 9; x++) {
    const X = x + off;
    if (x === 0 || x === 8) L.push(`<line x1="${X}" y1="${off}" x2="${X}" y2="${9 + off}" />`);
    else L.push(`<line x1="${X}" y1="${off}" x2="${X}" y2="${4 + off}" />`, `<line x1="${X}" y1="${5 + off}" x2="${X}" y2="${9 + off}" />`);
  }
  // 上下两座九宫的斜线
  L.push(`<line x1="3.5" y1="0.5" x2="5.5" y2="2.5" />`, `<line x1="5.5" y1="0.5" x2="3.5" y2="2.5" />`);
  L.push(`<line x1="3.5" y1="7.5" x2="5.5" y2="9.5" />`, `<line x1="5.5" y1="7.5" x2="3.5" y2="9.5" />`);
  return `<svg class="xqgrid" viewBox="0 0 9 10" preserveAspectRatio="none" aria-hidden="true">${L.join('')}</svg>`;
}

/** 上一步走出来的一步棋：起点到终点画一支箭头，别人一走完就能看清他动了哪个子。
 *  执黑（座位 1）时整盘是翻过来摆的，箭头也得跟着翻，否则黑方看到的是镜像位置。 */
function arrowSvg(last: any, flip: boolean) {
  if (!last || typeof last.from !== 'number' || typeof last.to !== 'number' || last.from < 0) return '';
  const px = (i: number) => (flip ? 8 - (i % 9) : i % 9) + 0.5;
  const py = (i: number) => (flip ? 9 - ((i / 9) | 0) : (i / 9) | 0) + 0.5;
  const x1 = px(last.from),
    y1 = py(last.from),
    x2 = px(last.to),
    y2 = py(last.to);
  const dx = x2 - x1,
    dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len,
    uy = dy / len;
  // 两端各让出 0.3 格，箭头尖落在终点棋子上，杆不压住起点
  const ax = x1 + ux * 0.3,
    ay = y1 + uy * 0.3;
  const bx = x2 - ux * 0.34,
    by = y2 - uy * 0.34;
  const hx = bx - ux * 0.2,
    hy = by - uy * 0.2;
  const nx = -uy,
    ny = ux;
  return `<svg class="xqarrow" viewBox="0 0 9 10" preserveAspectRatio="none" aria-hidden="true">
    <line x1="${ax}" y1="${ay}" x2="${hx + ux * 0.06}" y2="${hy + uy * 0.06}" />
    <polygon points="${bx},${by} ${hx + nx * 0.16},${hy + ny * 0.16} ${hx - nx * 0.16},${hy - ny * 0.16}" />
  </svg>`;
}

export function renderXq(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    lastSession = sess;
    xsel = -1;
  }
  if (ask && ask.qid !== lastQid) {
    lastQid = ask.qid;
    xsel = -1;
  }
  const myTurn = !!ask && ask.seat === c.mySeat;
  const flip = c.mySeat === 1;
  const board: number[] = v.board;
  const targets = xsel >= 0 ? legalMoves(board, xsel) : [];

  const cells: { i: number; cls: string; inner: string }[] = [];
  for (let dy = 0; dy < 10; dy++) {
    for (let dx = 0; dx < 9; dx++) {
      const x = flip ? 8 - dx : dx;
      const y = flip ? 9 - dy : dy;
      const i = idx(x, y);
      const p = board[i];
      const isSel = xsel === i;
      const isLast = v.last && (v.last.from === i || v.last.to === i);
      const isT = targets.includes(i);
      const cls = ['c'];
      if (isLast) cls.push('last');
      // 走子轨迹：起点和终点分开标记，一眼看出刚才从哪走到哪
      if (v.last && v.last.from === i) cls.push('from');
      if (v.last && v.last.to === i) cls.push('to');
      // 将军：把被将军那方的王圈红闪起来
      if (v.checkKing === i) cls.push('king-risk');
      if (p) {
        if (isT) cls.push('tgt');
        const col = colorOf(p);
        const t = typeOf(p);
        const txt = (PIECE_TXT as Record<number, string[]>)[t]?.[col] ?? '?';
        cls.push('has');
        cells.push({
          i,
          cls: cls.join(' '),
          inner: `<div class="p ${col === 0 ? 'red' : 'blackc'} ${isSel ? 'sel' : ''}">${txt}</div>`,
        });
      } else {
        cells.push({ i, cls: cls.join(' '), inner: isT ? '<div class="dot"></div>' : '' });
      }
    }
  }

  const sideTxt = (s: number) => (s === 0 ? '红方' : '黑方');
  const opp = 1 - c.mySeat;
  const oppName = c.table.seats[opp]?.name || '电脑';

  {
    // 落子 / 吃子 / 收局各响一次；只在步数或结果真的变了才响
    const st = ((c.table.session && c.table.session.state) || {}) as any;
    sfxStep('xq:move', `m${st.moveNo || 0}`, (prev) => {
      if (prev === undefined || !v.last) return;
      (v.last.cap ? sfxCapture : sfxClack)();
    });
    if (v.phase === 'over') {
      sfxStep('xq:over', `o${v.winner}:${v.reason}:${st.moveNo || 0}`, (prev) => {
        if (prev === undefined) return;
        (v.winner === c.mySeat ? sfxWin : sfxLose)();
      });
    }
  }
  /* 增量渲染（军棋那套搬过来）：以前每走一步整块 innerHTML 重来，90 格连同棋盘线、
     箭头全部重建，手机上量到 9.6ms/步，是五款里最慢的。现在骨架只搭一次，之后按格 diff，
     点击也从「90 格各绑一个 onclick」改成整盘委托一次。 */
  const fresh = !xqEl || !el.contains(xqEl) || xqSess !== sess;
  if (fresh) {
    el.innerHTML = `<div class="tablewrap">
      <div class="xqname" aria-hidden="true">象棋</div>
      <div class="opps"></div>
      <div class="center fit"><div class="xq">${gridSvg()}<div class="xqarw"></div>${cells
        .map((p) => `<div class="${p.cls}" data-cell="${p.i}">${p.inner}</div>`)
        .join(
          '',
        )}<div class="riverband">楚 河　　汉 界</div></div></div>
      <div class="mine" style="flex-shrink:0"></div>
    </div>`;
    xqEl = el.querySelector('.xq') as HTMLElement;
    xqSess = sess;
    xqCells = Array.from(xqEl.querySelectorAll('.c')) as HTMLElement[];
    /* 首建就把每格的「类名+内容」签名记下来：不记的话第一次增量会把 90 格全当变化重写一遍。 */
    for (let k = 0; k < cells.length; k++) {
      const n = xqCells[k];
      if (n) n.dataset.h = `${cells[k].cls}|${cells[k].inner}`;
    }
    xqEl.onclick = (ev) => {
      const t = (ev.target as HTMLElement).closest('.c') as HTMLElement | null;
      if (t && t.dataset.cell != null) tapFnX(Number(t.dataset.cell));
    };
  } else {
    for (let k = 0; k < cells.length; k++) {
      const n = xqCells[k];
      if (!n) continue;
      const p = cells[k];
      if (n.className !== p.cls) n.className = p.cls;
      const hk = `${p.cls}|${p.inner}`;
      if (n.dataset.h !== hk) {
        n.innerHTML = p.inner;
        n.dataset.h = hk;
      }
    }
  }
  // 箭头层：只有上一步或视角变了才重建
  {
    const arw = xqEl!.querySelector('.xqarw') as HTMLElement | null;
    const asig = v.last && typeof v.last.from === 'number' ? `${v.last.from}>${v.last.to}:${flip ? 1 : 0}` : '';
    if (arw && arw.dataset.sig !== asig) {
      arw.dataset.sig = asig;
      arw.innerHTML = arrowSvg(v.last, flip);
    }
  }
  // 对手条、备注区：都是小文本块，照旧整块换
  (el.querySelector('.opps') as HTMLElement).innerHTML = pseat({
    seat: opp,
    name: oppName,
    tag: sideTxt(opp).slice(0, 1),
    meta: sideTxt(opp),
    turn: v.turn === opp,
    away: !!c.table.seats[opp]?.away,
  });
  (el.querySelector('.mine') as HTMLElement).innerHTML = `${
    v.phase !== 'over' && v.checkSeat >= 0
      ? v.checkSeat === c.mySeat
        ? '<div class="checkbar me">被将军！必须应将</div>'
        : `<div class="checkbar">${esc(oppName)} 被将军</div>`
      : ''
  }${eatenHtml(c, v)}<div class="tip">${
    v.phase === 'over'
      ? v.winner === 2
        ? `和棋：${v.reason}`
        : `${v.winner === c.mySeat ? '你赢了' : '你输了'}（${v.reason}）`
      : myTurn
        ? `你执${sideTxt(c.mySeat)}，该你走`
        : `等 ${esc(c.table.seats[ask?.seat ?? -1]?.name || '')} 走棋…`
  }</div>${notesHtml(v)}<div class="actions">${
    c.table.mode === 'solo' && v.phase !== 'over' && (v.notes || []).length
      ? '<button class="btn ghost sm" data-undo>悔棋</button>'
      : ''
  }</div>`;

  /* 收局结算：象棋这边原来只把「你赢了（…）」写进底下一行小字，既没有结算卡、
     也没有「再来一局」按钮，战绩更是从来没记过（recordOnce 导进来了却没人调）。
     和军棋那条路对齐：弹同一张结算卡，顺手把这一局记进战绩。 */
  if (v.phase === 'over') {
    const win = v.winner === c.mySeat;
    const t = v.winner === 2 ? '和棋' : win ? '你赢了' : '你输了';
    const seed = (c.table.session as any)?.cfg?.seed ?? 0;
    const rec = recordOnce(c.def?.id || 'xiangqi', String(seed), v.winner === 2 ? 'd' : win ? 'w' : 'l');
    showOver('xiangqi', t, esc(v.reason || ''), c, totLine(c), recText(rec), win);
  } else clearOver('xiangqi', c);

  /* 盘面点击：闭包每次渲染更新到这里，委托只绑过一次 */
  tapFnX = (cell: number) => {
    if (!myTurn || v.phase === 'over') return;
    const p = board[cell];
    if (xsel >= 0 && targets.includes(cell)) {
      const from = xsel;
      xsel = -1;
      c.answer([from, cell]);
      return;
    }
    if (p && colorOf(p) === c.mySeat) {
      // 点了走不动的子（比如塞了象眼的相）要说话，不然像棋盘坏了
      const can = legalMoves(board, cell).length > 0;
      xsel = xsel === cell ? -1 : cell;
      renderXq(el, c);
      if (!can) c.toast('这枚棋子现在走不动');
      return;
    }
    xsel = -1;
    renderXq(el, c);
  };

  const ud = el.querySelector('[data-undo]') as HTMLElement | null;
  if (ud)
    ud.onclick = () => {
      if (!c.table.undo()) c.toast('这一步撤不了');
    };
  const again = el.querySelector('[data-again]') as HTMLElement | null;
  if (again)
    again.onclick = () => c.table.restart({ seed: newSeed(), seats: 2, opts: {} });
  if (fresh) fitBoard(el);
  scheduleFit(el);
}

/* 小屏（320×568）上象棋原来会顶出屏幕 75px：棋盘宽度顶满屏宽、行高跟着内容走，
   上面的对手条 + 下面的吃子区/记谱/按钮一叠，底栏就被挤到视口外面点不到了。
   棋盘按 aspect-ratio 9:10，控制宽度就等于控制高度，所以这里只压宽度。 */
function fitBoard(el: HTMLElement) {
  const board = el.querySelector('.xq') as HTMLElement | null;
  const box = board?.parentElement as HTMLElement | null;
  if (!board || !box) return;
  const avail = availFor(el, box);
  const w = Math.min(box.clientWidth, avail * 0.9);
  if (w <= 120) return;
  // 宽高都给死：只给宽时，max-height:100% 会跟着被撑大的 .center 走，格子被拉长。
  // 差得不多就不写——写一次 style 就多一次重排，实测每步白花 3ms 以上。
  const bw = Math.floor(w);
  if (Math.abs(board.offsetWidth - bw) > 3) {
    board.style.width = `${bw}px`;
    board.style.height = `${Math.floor((bw * 10) / 9)}px`;
  }
  placeName(el, board);
}

/** 竖屏上下那截空白放玩法名字：按棋盘实际位置算，挑宽的那一头居中摆，
 *  空白不到 64px 就干脆不摆（375×667 这种只有 54px，摆上去反而挤）。 */
function placeName(el: HTMLElement, board: HTMLElement) {
  const name = el.querySelector('.xqname') as HTMLElement | null;
  const wrap = el.querySelector('.tablewrap') as HTMLElement | null;
  if (!name || !wrap) return;
  if (!window.matchMedia || !window.matchMedia('(orientation: portrait)').matches) {
    name.style.display = '';
    name.style.top = '';
    name.style.height = '';
    return;
  }
  const wr = wrap.getBoundingClientRect();
  const br = board.getBoundingClientRect();
  const opps = wrap.querySelector('.opps') as HTMLElement | null;
  const mine = wrap.querySelector('.mine') as HTMLElement | null;
  const topStart = opps ? opps.getBoundingClientRect().bottom : wr.top;
  const botEnd = mine ? mine.getBoundingClientRect().top : wr.bottom;
  const gapTop = Math.max(0, br.top - topStart);
  const gapBot = Math.max(0, botEnd - br.bottom);
  const useTop = gapTop >= gapBot;
  const gap = useTop ? gapTop : gapBot;
  if (gap < 64) {
    name.style.display = 'none';
    return;
  }
  name.style.display = 'flex';
  name.style.top = `${Math.round((useTop ? topStart : br.bottom) - wr.top)}px`;
  name.style.height = `${Math.round(gap)}px`;
  // 字号跟着空白高度走：写死 vw 会在窄高屏上撑出空白、压到对手条
  const fs = Math.round(Math.min(gap * 0.72, wr.width * 0.5));
  name.style.fontSize = `${fs}px`;
}
const scheduleFit = makeFit(fitBoard);

const ORDER: Record<number, number> = { 5: 0, 4: 1, 6: 2, 3: 3, 2: 4, 1: 5, 7: 6 };

/** 被吃掉的子：起始局面减当前局面，红黑各一排。
 *  棋盘上下本来就有留白，正好放这个——一盘棋打到中盘，谁还剩什么一目了然。 */
function eatenHtml(c: Ctx, v: any) {
  const board: number[] = v.board || [];
  const startCnt = new Map<number, number>();
  const nowCnt = new Map<number, number>();
  for (const p of START) if (p) startCnt.set(p, (startCnt.get(p) || 0) + 1);
  for (const p of board) if (p) nowCnt.set(p, (nowCnt.get(p) || 0) + 1);
  const dead: number[] = [];
  for (const [p, n] of startCnt) {
    const d = n - (nowCnt.get(p) || 0);
    for (let i = 0; i < d; i++) dead.push(p);
  }
  if (!dead.length) return '';
  const pick = (col: number) =>
    dead
      .filter((p) => colorOf(p) === col)
      .sort((a, b) => (ORDER[typeOf(a)] ?? 9) - (ORDER[typeOf(b)] ?? 9))
      .map((p) => `<i class="d p${col}">${PIECE_TXT[typeOf(p)]?.[col] || '?'}</i>`)
      .join('');
  const mine = pick(c.mySeat);
  const foe = pick(1 - c.mySeat);
  // 子力差：只看被吃掉的子，按车9 马4 炮4.5 兵1 士/相2 折算。
  // 象棋残局里「我还赚不赚」比「谁少一个马」直白得多。
  const VAL = [0, 0, 2, 2, 4, 9, 4.5, 1];
  const worth = (col: number) =>
    dead.filter((q) => colorOf(q) === col).reduce((a, q) => a + (VAL[typeOf(q)] || 0), 0);
  const diff = worth(1 - c.mySeat) - worth(c.mySeat);
  const advTxt =
    diff === 0 ? '子力持平' : `子力 ${diff > 0 ? '+' : ''}${Number(diff.toFixed(1))}`;
  return `<div class="eaten">
    ${mine ? `<span class="who">你失</span><span class="row">${mine}</span>` : ''}
    ${foe ? `<span class="who">对方失</span><span class="row">${foe}</span>` : ''}
    <span class="adv${diff > 0 ? ' up' : diff < 0 ? ' dn' : ''}">${advTxt}</span>
  </div>`;
}

/** 棋谱：按回合两两排列，红左黑右，最新一步高亮。象棋不带记谱等于走完就忘。 */
function notesHtml(v: any) {
  const notes: { no: number; seat: number; txt: string }[] = v.notes || [];
  if (!notes.length) return '';
  // 每两步凑一行：红先走，所以第 1、3、5… 是红
  const rows: string[] = [];
  for (let i = 0; i < notes.length; i += 2) {
    const a = notes[i];
    const b = notes[i + 1];
    const last = i + 1 >= notes.length - 1;
    rows.push(
      `<div class="nrow"><span class="nno">${(a.no + 1) / 2}</span>` +
        `<span class="nred${last && !b ? ' cur' : ''}">${esc(a.txt)}</span>` +
        `<span class="nblk${last && b ? ' cur' : ''}">${b ? esc(b.txt) : ''}</span></div>`,
    );
  }
  return `<div class="notes${notesOpen ? ' open' : ''}"><div class="nhead" data-notes>棋谱 <b>${notes.length}</b> 手 ${
    notesOpen ? '▾' : '▸'
  }</div><div class="nlist">${rows.join('')}</div></div>`;
}

