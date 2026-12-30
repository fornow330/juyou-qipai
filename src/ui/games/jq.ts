import { esc } from '../esc';
import type { Ctx } from '../app';
import { sfxBomb, sfxCapture, sfxClack, sfxLose, sfxStep, sfxWin } from '../sfx';
import {
  T_NAME,
  cell,
  cx,
  cy,
  ALL_CAMPS,
  HQ,
  HQ2,
  gx,
  hqOf,
  isCamp,
  isHQ,
  isRail,
  localRow,
  ownCells,
  randomSetup,
} from '../../games/junqi/engine';

/* 横屏棋盘一格只有二十几像素，棋子要缩成单字。直接取名字第一个字会撞车：
   「军长」和「军旗」都成了「军」，一盘上同时出现根本分不出哪个是旗。
   这里给会撞的、以及取首字不直观的单独指定一个更好认的字。 */
const SHORT: Record<string, string> = { 军长: '军', 军旗: '旗', 地雷: '雷', 炸弹: '炸', 司令: '司' };
const shortOf = (name: string) => SHORT[name] ?? name[0] ?? '?';
import { rng } from '../../core/rng';
import { clearOver, showOver, totLine } from './overbox';
import { recordOnce, recText } from '../record';
import { pseat } from './seat';

let layout: { c: number; t: number }[] | null = null;

/** 常用阵型存本机：记「第几列 + 从自己底线数第几排 + 子种」，
 *  这样换座位（执红/执蓝）照样能用，不会上下颠倒。 */
const SETUP_KEY = 'qipai.jq.setup.v1';
type SavedP = { x: number; r: number; t: number };

function loadSetup(): SavedP[] | null {
  try {
    const j = JSON.parse(localStorage.getItem(SETUP_KEY) || 'null');
    if (!Array.isArray(j) || j.length !== 25) return null;
    return j.filter((p: any) => typeof p.x === 'number' && typeof p.r === 'number' && typeof p.t === 'number');
  } catch {
    return null;
  }
}

function saveSetup(lay: { c: number; t: number }[], seat: number) {
  const out: SavedP[] = lay.map((p) => ({ x: cx(p.c), r: localRow(cy(p.c), seat), t: p.t }));
  try {
    localStorage.setItem(SETUP_KEY, JSON.stringify(out));
    return true;
  } catch {
    return false;
  }
}

/** 把存下的阵型映射回当前座位的真实格子 */
function applySetup(saved: SavedP[], seat: number): { c: number; t: number }[] {
  return saved.map((p) => ({ c: cell(p.x, seat === 0 ? 11 - p.r : p.r), t: p.t }));
}
let layFor = -1;
let layQid = -1;
let pick = -1;
/** 阵亡面板是否摊开：每走一步都会重绘，状态存在这里才不会一直自己收起来 */
let deadOpen = false;
let sel = -1;
/** 上一手已经闪过的落点：同一手不因为重渲染反复闪 */
let hitKey = '';
let hitSess: any = null;
/** 交战动画的进度。整块棋盘是每次重画都重建 DOM 的，动画挂在新节点上会被打断，
 *  所以记下开始时刻，重画后按已过时间用负 delay 接着播。 */
const HIT_MS = 1500;
let fx: { key: string; text: string; from: number; to: number; at: number; kill: boolean } | null = null;
let lastQid = -1;
/** 上一帧渲染的是哪一局。重开一局时 Session 会换新对象，靠它清零本页的临时状态。
 *  （只比 qid 不行：新一局的 qid 又从 1 数起，会和上一局的 1 撞上，
 *   结果「再来一局」沿用了上一局摆好的阵，对手一局就看熟了你的雷位。） */
let lastSession: any = null;

/** 军棋正规盘面：铁路双线贯通、行营圈、大本营方框。
 *  线画在格心（棋子站的位置），和真实陆战棋盘一致。 */
let gridCache: string | null = null;
function boardSvg() {
  if (gridCache) return gridCache;
  const G: string[] = [];
  const L: string[] = [];
  // 连到行营的线要停在圆圈边：直接穿过去会在圆圈里画出一个「米」字
  const gl = (x1: number, y1: number, x2: number, y2: number) => {
    const a = cell(Math.floor(x1), Math.floor(y1));
    const b2 = cell(Math.floor(x2), Math.floor(y2));
    let ax = x1,
      ay = y1,
      bx = x2,
      by = y2;
    const dx = bx - ax,
      dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len,
      uy = dy / len;
    if (isCamp(a)) {
      ax += ux * 0.29;
      ay += uy * 0.29;
    }
    if (isCamp(b2)) {
      bx -= ux * 0.29;
      by -= uy * 0.29;
    }
    G.push(`<line x1="${ax.toFixed(3)}" y1="${ay.toFixed(3)}" x2="${bx.toFixed(3)}" y2="${by.toFixed(3)}" />`);
  };
  /* 铁路画成双轨：以前一条单线和公路长一个样，缩到手机上整盘只剩一片细线，
     看不出哪条能一口气跑到底。两条平行线一摆，铁路和公路立刻分得开。 */
  const rail = (x1: number, y1: number, x2: number, y2: number) => {
    const off = 0.085;
    if (y1 === y2) {
      L.push(`<line class="r" x1="${x1}" y1="${y1 - off}" x2="${x2}" y2="${y2 - off}" />`);
      L.push(`<line class="r" x1="${x1}" y1="${y1 + off}" x2="${x2}" y2="${y2 + off}" />`);
    } else {
      L.push(`<line class="r" x1="${x1 - off}" y1="${y1}" x2="${x2 - off}" y2="${y2}" />`);
      L.push(`<line class="r" x1="${x1 + off}" y1="${y1}" x2="${x2 + off}" y2="${y2}" />`);
    }
  };

  // 公路：横竖相邻都连着。以前整张盘只画了铁路，斜着走行营看起来像凭空多出来的走法
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 5; x++) {
      if (x < 4) gl(x + 0.5, y + 0.5, x + 1.5, y + 0.5);
      if (y < 11) gl(x + 0.5, y + 0.5, x + 0.5, y + 1.5);
    }
  }
  // 行营是十字路口：四个斜角也通（两个行营斜挨着时只画一条）
  const seen = new Set<string>();
  for (const cc of ALL_CAMPS) {
    const x = cx(cc),
      y = cy(cc);
    for (const [dx, dy] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const nx = x + dx,
        ny = y + dy;
      if (nx < 0 || nx > 4 || ny < 0 || ny > 11) continue;
      const key = [cc, cell(nx, ny)].sort((a, b) => a - b).join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      gl(x + 0.5, y + 0.5, nx + 0.5, ny + 0.5);
    }
  }

  for (const y of [1, 5, 6, 10]) rail(0.5, y + 0.5, 4.5, y + 0.5); // 横向铁路
  rail(0.5, 0.5, 0.5, 11.5); // 左边线全列
  rail(4.5, 0.5, 4.5, 11.5); // 右边线全列
  // 中间那道铁路要绕开第 4 排的两个行营（黑方 (2,3)、红方 (2,8)）：
  // 行营不是铁路格，铁路到行营边沿就断，出了行营再接上
  rail(2.5, 1.5, 2.5, 3);
  rail(2.5, 4, 2.5, 8);
  rail(2.5, 9, 2.5, 10.5);

  const D: string[] = [];
  for (const cc of ALL_CAMPS)
    D.push(`<circle class="cp" cx="${cx(cc) + 0.5}" cy="${cy(cc) + 0.5}" r="0.32" />`);
  for (const cc of [...HQ, ...HQ2])
    D.push(`<rect class="hqt" x="${cx(cc) + 0.1}" y="${cy(cc) + 0.1}" width="0.78" height="0.78" rx="0.1" />`);
  gridCache = `<svg class="jqgrid" viewBox="0 0 5 12" preserveAspectRatio="none" aria-hidden="true"><g class="g">${G.join('')}</g>${L.join('')}${D.join('')}</svg>`;
  return gridCache;
}

/** 把交战动画挂到刚落成的 DOM 上：两格各荡一圈，落点浮出交战结果。
 *  重画后调用时用负 animation-delay 从上次的进度接着播，不会闪一下又重头开始。 */
function paintFx(el: HTMLElement) {
  if (!fx) return;
  const past = Date.now() - fx.at;
  if (past >= HIT_MS) {
    fx = null;
    return;
  }
  const d = -(past / 1000);
  const host = el.querySelector(`[data-cell="${fx.to}"]`) as HTMLElement | null;
  if (!host) return;
  const fromEl = el.querySelector(`[data-cell="${fx.from}"]`) as HTMLElement | null;
  for (const n of [host, fromEl]) {
    if (!n) continue;
    n.classList.add('hit');
    n.style.setProperty('--hitd', `${d}s`);
  }
  const pop = document.createElement('div');
  // 最左/最右一列的落点，浮字居中会飘出棋盘外，改成贴边对齐
  const cx2 = fx.to % 5;
  pop.className = 'bpop' + (fx.kill ? ' kill' : '') + (cx2 <= 0 ? ' lft' : cx2 >= 4 ? ' rgt' : '');
  pop.textContent = fx.text;
  pop.style.animationDelay = `${d}s`;
  host.appendChild(pop);
}

export function renderJq(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    lastSession = sess;
    layout = null;
    layQid = -1;
    pick = -1;
    sel = -1;
  }
  if (ask && ask.qid !== lastQid) {
    lastQid = ask.qid;
    sel = -1;
  }
  const setup = !!ask && ask.t === 'setup' && ask.seat === c.mySeat;
  if (setup) {
    // 换了一局（问题编号变了）就重新随机，不要沿用上一局的布阵
    if (ask && ask.qid !== layQid) {
      layQid = ask.qid;
      layout = null;
    }
    if (!layout || layFor !== c.mySeat) {
      const sv = loadSetup();
      layout = sv ? applySetup(sv, c.mySeat) : randomSetup(rng(Date.now() & 0xffff), c.mySeat);
      layFor = c.mySeat;
      pick = -1;
    }
  }

  const layMap = new Map<number, number>();
  if (setup && layout) for (const p of layout) layMap.set(p.c, p.t);
  const myCells = new Set(ownCells(c.mySeat));
  const steps = (v.moves || []).filter((m: any) => m.from === sel);
  const targets = steps.map((m: any) => m.to);
  // 斜着走一步的落点单独标出来：军棋的斜线只长在行营身上，一个点看不出它是
  // 从圆圈里斜出来的还是普通格斜穿的，标成青色玩家才知道「这一步是靠行营才有的」
  const diagSet = new Set(
    steps
      .filter((m: any) => Math.abs(cx(m.to) - cx(sel)) === 1 && Math.abs(cy(m.to) - cy(sel)) === 1)
      .map((m: any) => m.to),
  );

  const cells: string[] = [];
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 5; x++) {
      const i = cell(x, y);
      const cls = ['c'];
      if (isRail(i)) cls.push('rail');
      if (isCamp(i)) cls.push('camp');
      if (isHQ(i)) cls.push('hq');
      const piece = v.cells ? v.cells[i] : null;
      let inner = '';
      if (setup && myCells.has(i)) {
        const t = layMap.get(i);
        // data-s 是单字简称：横屏棋盘窄，整名两个汉字挤不下，CSS 在横屏时改用它
        if (t) inner = `<div class="p ${pick === i ? 'sel' : ''}" data-s="${shortOf(T_NAME[t])}"><span class="pt">${T_NAME[t]}</span></div>`;
      } else if (piece) {
        const hidden = piece.hidden || !piece.t;
        const mine = piece.o === c.mySeat;
        // 能吃的敌子要看得出来：以前只有空格目标画金点，敌人占着的格子一点提示都没有
        if (!mine && targets.includes(i)) cls.push(diagSet.has(i) ? 'atk diag' : 'atk');
        // 亮明的敌子挂个「敌」角标：整盘都是同形状的小方块，光靠底色分敌我，
        // 残局里混在一起容易把自己的子和对手亮出来的子数串
        const tag = !mine && !hidden ? '<i class="fk">敌</i>' : '';
        const label = hidden ? '?' : T_NAME[piece.t] || '?';
        inner = `<div class="p ${mine ? '' : 'foe'} ${sel === i ? 'sel' : ''}" data-s="${shortOf(label)}">${tag}<span class="pt">${label}</span></div>`;
      } else if (targets.includes(i)) {
        cls.push(diagSet.has(i) ? 'move diag' : 'move');
      }
      cells.push(`<div class="${cls.join(' ')}" data-cell="${i}">${inner}</div>`);
    }
  }

  const legalFrom = new Set((v.moves || []).map((m: any) => m.from));
  {
    // 军棋：每走一步响一次，吃子重一点，炸弹用闷响，收局分胜负
    const st = ((c.table.session && c.table.session.state) || {}) as any;
    const n = (st.log || []).length + (st.moveNo || 0);
    sfxStep('jq:move', `m${n}`, (prev) => {
      if (prev === undefined || !v.last) return;
      const t = String(v.last.text || '');
      if (t.includes('炸弹') || t.includes('同归')) sfxBomb();
      else if (t.includes('吃') || t.includes('阵亡') || t.includes('军旗')) sfxCapture();
      else sfxClack();
    });
    if (v.phase === 'over') {
      sfxStep('jq:over', `o${v.winner}:${v.reason}`, (prev) => {
        if (prev === undefined) return;
        (v.winner === c.mySeat ? sfxWin : sfxLose)();
      });
    }
  }
  el.innerHTML = `<div class="tablewrap">
    <div class="opps">
      ${pseat({
        seat: 1 - c.mySeat,
        name: c.table.seats[1 - c.mySeat]?.name || '电脑',
        tag: '敌',
        meta: v.phase === 'setup' ? '布阵中' : `剩 ${v.alive ? v.alive[1 - c.mySeat] : 25} 子`,
        turn: v.turn === 1 - c.mySeat,
        away: !!c.table.seats[1 - c.mySeat]?.away,
      })}
    </div>
    <div class="center fit"><div class="jq">${boardSvg()}${cells.join('')}</div></div>
    <div class="mine">
      <div class="tip">${tipText(c, v, ask, setup)}</div>
      ${deadHtml(c, v)}
      ${
        setup
          ? `<div class="actions"><button class="btn ghost sm" data-save>存为常用阵</button><button class="btn ghost" data-shuffle>换一种</button><button class="btn" data-ok>确认布阵</button></div>`
          : ''
      }
      ${v.log && v.log.length ? `<div class="logline">${esc(v.log[v.log.length - 1])}</div>` : ''}
    </div>
  </div>`;

  fitBoard(el);

  const dl = el.querySelector('[data-dead]') as HTMLElement | null;
  if (dl)
    dl.onclick = () => {
      deadOpen = !deadOpen;
      (dl.nextElementSibling as HTMLElement | null)?.classList.toggle('open', deadOpen);
    };

  // 吃子 / 阵亡 / 炸弹同归 / 夺旗：落点红圈荡一下，让交战有反馈
  {
    const sess = (c.table as any).session;
    if (hitSess !== sess) {
      hitSess = sess;
      hitKey = '';
    }
    const l = v.last;
    const key = l && typeof l.to === 'number' ? `${l.from}>${l.to}:${l.text || ''}` : '';
    if (key && key !== hitKey) {
      hitKey = key;
      const text = String(l.text || '');
      if (/吃|阵亡|同归|军旗|夺得|挖/.test(text)) {
        fx = {
          key,
          text,
          from: l.from,
          to: l.to,
          at: Date.now(),
          kill: /吃|阵亡|同归|夺得|挖/.test(text),
        };
      }
    }
  }
  paintFx(el);
  if (v.phase === 'over') {
    const nm = (i: number) => esc(c.table.seats[i]?.name || (i === c.mySeat ? '我' : '电脑'));
    const rows = `<div class="res"><span>${nm(c.mySeat)}</span><span>剩 ${v.alive ? v.alive[c.mySeat] : '-'} 子</span></div>
      <div class="res"><span>${nm(1 - c.mySeat)}</span><span>剩 ${v.alive ? v.alive[1 - c.mySeat] : '-'} 子</span></div>`;
    const t = v.winner === 2 ? '和棋' : v.winner === c.mySeat ? '你赢了' : '你输了';
    // 副标题只说原因，否则「你输了」会和标题重复一遍
    const win = v.winner === c.mySeat;
    const sub =
      v.winner === 2
        ? esc(v.reason)
        : v.reason === '夺得军旗'
          ? (win ? '你夺得了对方的军旗' : '你的军旗被夺走了')
          : v.reason === '对方无子可动'
            ? (win ? '对方没有能走的子' : '你没有能走的子了')
            : esc(v.reason);
    const seed = (c.table.session as any)?.cfg?.seed ?? 0;
    const rec = recordOnce(c.def?.id || 'junqi', String(seed), v.winner === 2 ? 'd' : v.winner === c.mySeat ? 'w' : 'l');
    showOver('junqi', t, sub, c, (rows || '') + totLine(c), recText(rec), v.winner === c.mySeat);
    // 底部那颗按钮先于结算层画出来，挂完就把重复的撤掉
  } else clearOver('junqi');
  el.querySelectorAll('[data-cell]').forEach((n) => {
    const i = Number((n as HTMLElement).dataset.cell);
    (n as HTMLElement).onclick = () => {
      if (setup) {
        if (!myCells.has(i) || !layMap.has(i)) return;
        if (pick < 0) pick = i;
        else if (pick === i) pick = -1;
        else {
          // 交换两个子的位置
          const a = layout!.find((p) => p.c === pick)!;
          const b = layout!.find((p) => p.c === i)!;
          const tc = a.c;
          a.c = b.c;
          b.c = tc;
          const okA = valid(a, c.mySeat),
            okB = valid(b, c.mySeat);
          if (!okA || !okB) {
            // 先按「换过去之后」的样子取原因，再还原，不然提示说的是换之前的位置
            const bad = whyBad(!okA ? a : b, c.mySeat);
            const t2 = a.c;
            a.c = b.c;
            b.c = t2;
            c.toast(bad);
          }
          pick = -1;
        }
        renderJq(el, c);
        return;
      }
      if (v.phase !== 'play' || v.turn !== c.mySeat) return;
      const piece = v.cells[i];
      if (sel >= 0 && targets.includes(i)) {
        const from = sel;
        sel = -1;
        c.answer({ from, to: i });
        return;
      }
      if (piece && piece.o === c.mySeat) {
        if (!legalFrom.has(i)) {
          c.toast('这枚棋子现在动不了');
          return;
        }
        sel = sel === i ? -1 : i;
        renderJq(el, c);
        return;
      }
      sel = -1;
      renderJq(el, c);
    };
  });
  const sh = el.querySelector('[data-shuffle]') as HTMLElement | null;
  if (sh)
    sh.onclick = () => {
      layout = randomSetup(rng((Date.now() ^ 0x5f37) & 0xffff), c.mySeat);
      pick = -1;
      renderJq(el, c);
    };
  const sv = el.querySelector('[data-save]') as HTMLElement | null;
  if (sv)
    sv.onclick = () => {
      if (!layout) return;
      c.toast(saveSetup(layout, c.mySeat) ? '阵型已存到本机，下次布阵自动用' : '存不下（浏览器不允许）');
    };
  const ok = el.querySelector('[data-ok]') as HTMLElement | null;
  if (ok)
    ok.onclick = () => {
      if (!layout) return;
      const ans = layout.map((p) => ({ c: p.c, t: p.t }));
      const l = layout;
      layout = null;
      c.answer(ans);
    };
  const again = el.querySelector('[data-again]') as HTMLElement | null;
  if (again) again.onclick = () => c.table.restart({ seed: (Date.now() % 100000) + 11, seats: 2, opts: {} });
}

function valid(p: { c: number; t: number }, seat: number) {
  if (p.t === 11) return localRow(cy(p.c), seat) <= 1; // 地雷只在底线两排
  if (p.t === 12) return hqOf(seat).includes(p.c); // 军旗必须在大本营
  if (p.t === 10 && localRow(cy(p.c), seat) === 5) return false; // 炸弹不能在前线第一排
  if (isHQ(p.c)) return false; // 大本营只放得下军旗和地雷
  return true;
}

function whyBad(p: { c: number; t: number }, seat: number) {
  if (p.t === 11) return '地雷只能放最后两排';
  if (p.t === 12) return '军旗必须放在大本营';
  if (p.t === 10 && localRow(cy(p.c), seat) === 5) return '炸弹不能放前线第一排';
  if (isHQ(p.c)) return '大本营只放军旗和地雷';
  return '这样摆不合规则';
}

function tipText(c: Ctx, v: any, ask: any, setup: boolean) {
  if (v.phase === 'over') {
    if (v.winner === 2) return `和棋：${v.reason}`;
    const win = v.winner === c.mySeat;
    if (v.reason === '夺得军旗') return win ? '你赢了（夺得军旗）' : '你输了（军旗被夺）';
    if (v.reason === '对方无子可动') return win ? '你赢了（对方无子可动）' : '你输了（无子可动）';
    return `${win ? '你赢了' : '你输了'}（${v.reason}）`;
  }
  if (setup) return '布阵：点两个自己的棋子可以交换位置，军旗必须在大本营、地雷在底线两排';
  if (v.phase === 'setup') return `等 ${esc(c.table.seats[ask?.seat]?.name || '对方')} 布阵…`;
  if (!ask) return '等待…';
  if (ask.seat === c.mySeat) {
    if (!v.last) return '你出动';
    // 自己走的子可以直接报名字，比只看坐标好回想。
    // 坐标下面那行日志已经在写了，这里不再重复一遍同样的「第X列第Y行 → …」
    const nm = v.last.by === c.mySeat && v.last.t > 0 ? T_NAME[v.last.t] : '';
    return nm ? `你出动（上一步：${nm}）` : '你出动';
  }
  return `等 ${esc(c.table.seats[ask.seat]?.name || '')} 走棋…`;
}

/** 军棋是 5 列 × 12 行的窄长棋盘：高度按可用空间定，宽度由 aspect-ratio 推。
 *  以前只在渲染时算一次，转屏或地址栏收起后就还是老尺寸（横屏一半在屏幕外），
 *  现在 App 的 resize 重绘会再调一次。 */
function fitBoard(el: HTMLElement) {
  const board = el.querySelector('.jq') as HTMLElement | null;
  const box = board?.parentElement;
  if (!board || !box) return;
  const h = box.clientHeight;
  const w = box.clientWidth;
  const bh = Math.min(h, (w * 12) / 5);
  board.style.height = `${Math.floor(bh)}px`;
}

/** 阵亡列表：打到最后能回看双方各死了哪些子（敌方未亮明的显示成「?」） */
function deadHtml(c: Ctx, v: any) {
  const list: { o: number; t: number; c: number }[] = v.dead || [];
  if (!list.length) return '';
  const me = c.mySeat;
  const mine = list.filter((d) => d.o === me);
  const foe = list.filter((d) => d.o !== me);
  // 军棋规则：交战过的子双方都亮明，所以阵亡列表直接写子名，鼠标停留能看死在哪
  const chip = (d: any) =>
    `<span class="dchip" title="第${(d.c % 5) + 1}列第${Math.floor(d.c / 5) + 1}行">${T_NAME[d.t] || '子'}</span>`;
  // 还活着、并且已经亮明的子：残局时靠它算双方还剩哪些子，不比数棋盘上的「?」差
  const open: { o: number; t: number; c: number }[] = [];
  for (const k of Object.keys(v.cells || {})) {
    const cell = (v.cells as any)[k];
    if (cell && !cell.hidden && cell.t > 0) open.push({ o: cell.o, t: cell.t, c: Number(k) });
  }
  const myOpen = open.filter((x) => x.o === me);
  const foeOpen = open.filter((x) => x.o !== me);
  return `<div class="deadbar">
    <button class="dbtn" data-dead>阵亡 · 我 ${mine.length} · 敌 ${foe.length}</button>
    <div class="dlist${deadOpen ? ' open' : ''}">
      <div class="drow"><span class="dwho">我</span>${mine.map((d) => chip(d)).join('') || '<span class="dsub">无</span>'}</div>
      <div class="drow"><span class="dwho">敌</span>${foe.map((d) => chip(d)).join('') || '<span class="dsub">无</span>'}</div>
      <div class="drow"><span class="dwho">在</span>${myOpen.map((d) => chip(d)).join('') || '<span class="dsub">无</span>'}</div>
      <div class="drow"><span class="dwho">明</span>${foeOpen.map((d) => chip(d)).join('') || '<span class="dsub">敌方还都在暗处</span>'}</div>
    </div>
  </div>`;
}

