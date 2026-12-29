import type { Ask } from '../../core/flow';
import type { GameCfg, GameDef } from '../../core/session';
import { ask, say, type Flow } from '../../core/flow';
import { rng } from '../../core/rng';

/* 象棋：9×10 棋盘，y=0 是黑方底线，y=9 是红方底线。
 * 棋子编码 0=空，type 1将 2士 3象 4马 5车 6炮 7兵；红=type，黑=type+8。 */

export const K = 1,
  A = 2,
  B = 3,
  N = 4,
  R = 5,
  C = 6,
  P = 7;

export const typeOf = (p: number) => (p ? (p > 8 ? p - 8 : p) : 0);
export const colorOf = (p: number) => (p ? (p > 8 ? 1 : 0) : -1); // 0 红，1 黑
export const PIECE_TXT: Record<number, [string, string]> = {
  1: ['帅', '将'],
  2: ['仕', '士'],
  3: ['相', '象'],
  4: ['马', '马'],
  5: ['车', '车'],
  6: ['炮', '炮'],
  7: ['兵', '卒'],
};

export const idx = (x: number, y: number) => y * 9 + x;

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 中文记谱（炮二平五 这种）。
 *  规则要点：红方从右往左数 1-9，黑方从左往右数 1-9；
 *  同列有两个以上同种子用「前/后」代替列号；
 *  车炮兵将进退写步数，马象士进退写目标列号。 */
export function notate(board: number[], from: number, to: number): string {
  const p = board[from];
  if (!p) return '';
  const type = typeOf(p);
  const col = colorOf(p);
  const name: string = PIECE_TXT[type][col === 1 ? 1 : 0];
  const fx = from % 9;
  const fy = Math.floor(from / 9);
  const tx = to % 9;
  const ty = Math.floor(to / 9);
  // 红方用中文数字，黑方用阿拉伯数字——跟正式棋谱的写法一致，一眼能分出谁走的
  const num = (x: number): string => {
    const n = col === 0 ? 9 - x : x + 1;
    return col === 0 ? (CN[n - 1] as string) : String(n);
  };

  // 同一列上还有没有同种同色的棋子
  const same: number[] = [];
  for (let y = 0; y < 10; y++) if (board[idx(fx, y)] === p) same.push(y);
  let head: string;
  if (same.length >= 2) {
    same.sort((a, b) => a - b);
    // 「前」是朝对方那一侧：红方在前=行号小，黑方在前=行号大
    const order = col === 0 ? same : same.slice().reverse();
    const i = order.indexOf(fy);
    // 两个用「前/后」，三个用「前/中/后」，四个以上用「前」＋中间的「二/三/四」＋「后」
    // （象棋竞赛规则：一线四个以上同种棋子时，只有最前和最后用前/后，中间位次用数字）
    const n = order.length;
    const tag =
      n === 2 ? (i === 0 ? '前' : '后')
      : n === 3 ? (['前', '中', '后'][i] as string)
      : (i === 0 ? '前' : i === n - 1 ? '后' : (CN[i] as string));
    head = `${tag}${name}`;
  } else {
    head = `${name}${num(fx)}`;
  }

  let act: string;
  if (ty === fy) act = `平${num(tx)}`;
  else {
    const forward = col === 0 ? ty < fy : ty > fy;
    const dir = forward ? '进' : '退';
    // 直行的走子写步数，斜行的写落到哪一列
    const bySteps = type === R || type === C || type === P || type === K;
    const step = Math.abs(ty - fy);
    act = `${dir}${bySteps ? (col === 0 ? (CN[step - 1] as string) : String(step)) : num(tx)}`;
  }
  return head + act;
}
const inBoard = (x: number, y: number) => x >= 0 && x < 9 && y >= 0 && y < 10;

export const START = (() => {
  const b: number[] = new Array(90).fill(0);
  const back = [R, N, B, A, K, A, B, N, R];
  for (let x = 0; x < 9; x++) {
    b[x] = 8 + back[x];
    b[81 + x] = back[x];
  }
  b[idx(1, 2)] = 8 + C;
  b[idx(7, 2)] = 8 + C;
  b[idx(1, 7)] = C;
  b[idx(7, 7)] = C;
  for (const x of [0, 2, 4, 6, 8]) {
    b[idx(x, 3)] = 8 + P;
    b[idx(x, 6)] = P;
  }
  return b;
})();

function inPalace(x: number, y: number, color: number) {
  if (x < 3 || x > 5) return false;
  return color === 0 ? y >= 7 && y <= 9 : y >= 0 && y <= 2;
}

const ORTH = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** 伪合法走法（不检查自己是否被将军） */
export function pseudoMoves(b: number[], from: number): number[] {
  const p = b[from];
  if (!p) return [];
  const t = typeOf(p);
  const col = colorOf(p);
  const x = from % 9;
  const y = (from / 9) | 0;
  const out: number[] = [];
  const put = (tx: number, ty: number) => {
    if (!inBoard(tx, ty)) return;
    const q = b[idx(tx, ty)];
    if (q && colorOf(q) === col) return;
    out.push(idx(tx, ty));
  };
  if (t === R || t === C) {
    for (const [dx, dy] of ORTH) {
      let tx = x + dx,
        ty = y + dy;
      let screen = false;
      while (inBoard(tx, ty)) {
        const q = b[idx(tx, ty)];
        if (t === R) {
          if (!q) out.push(idx(tx, ty));
          else {
            if (colorOf(q) !== col) out.push(idx(tx, ty));
            break;
          }
        } else {
          if (!screen) {
            if (!q) out.push(idx(tx, ty));
            else screen = true;
          } else if (q) {
            if (colorOf(q) !== col) out.push(idx(tx, ty));
            break;
          }
        }
        tx += dx;
        ty += dy;
      }
    }
  } else if (t === N) {
    // [dx, dy, 马腿x, 马腿y]：竖着走的马腿在正上下，横着走的马腿在正左右
    const legs: [number, number, number, number][] = [
      [1, 2, 0, 1],
      [-1, 2, 0, 1],
      [1, -2, 0, -1],
      [-1, -2, 0, -1],
      [2, 1, 1, 0],
      [2, -1, 1, 0],
      [-2, 1, -1, 0],
      [-2, -1, -1, 0],
    ];
    for (const [dx, dy, lx, ly] of legs) {
      const tx = x + dx,
        ty = y + dy;
      if (!inBoard(tx, ty)) continue;
      if (b[idx(x + lx, y + ly)]) continue; // 蹩马腿
      const q = b[idx(tx, ty)];
      if (!q || colorOf(q) !== col) out.push(idx(tx, ty));
    }
  } else if (t === B) {
    for (const [dx, dy] of [
      [2, 2],
      [2, -2],
      [-2, 2],
      [-2, -2],
    ]) {
      const tx = x + dx,
        ty = y + dy;
      if (!inBoard(tx, ty)) continue;
      if (col === 0 && ty < 5) continue; // 象不过河
      if (col === 1 && ty > 4) continue;
      if (b[idx(x + dx / 2, y + dy / 2)]) continue; // 塞象眼
      const q = b[idx(tx, ty)];
      if (!q || colorOf(q) !== col) out.push(idx(tx, ty));
    }
  } else if (t === A) {
    for (const [dx, dy] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const tx = x + dx,
        ty = y + dy;
      if (!inPalace(tx, ty, col)) continue;
      const q = b[idx(tx, ty)];
      if (!q || colorOf(q) !== col) out.push(idx(tx, ty));
    }
  } else if (t === K) {
    for (const [dx, dy] of ORTH) {
      const tx = x + dx,
        ty = y + dy;
      if (!inPalace(tx, ty, col)) continue;
      const q = b[idx(tx, ty)];
      if (!q || colorOf(q) !== col) out.push(idx(tx, ty));
    }
  } else if (t === P) {
    const dy = col === 0 ? -1 : 1;
    put(x, y + dy);
    const crossed = col === 0 ? y <= 4 : y >= 5;
    if (crossed) {
      put(x - 1, y);
      put(x + 1, y);
    }
  }
  return out;
}

export function findKing(b: number[], col: number): number {
  const target = col === 0 ? K : 8 + K;
  for (let i = 0; i < 90; i++) if (b[i] === target) return i;
  return -1;
}

/* 找王的缓存：inCheck 是搜索里被调用最多的函数，原先每次都全盘扫 90 格找王。
 *  这里只记「上次找到的位置」，用前先验证那一格还是这方的王，不是就重扫——
 *  任何外部直接改棋盘（applyMove、开新局、测试里手搓棋盘）都不会读到脏值。 */
const kpos: number[] = [-1, -1];
function kingOf(b: number[], col: number): number {
  const p = kpos[col];
  if (p >= 0 && b[p] === (col === 0 ? K : 8 + K)) return p;
  const k = findKing(b, col);
  kpos[col] = k;
  return k;
}

/** 将帅照面 */
export function kingsFacing(b: number[]): boolean {
  const rk = kingOf(b, 0);
  const bk = kingOf(b, 1);
  if (rk < 0 || bk < 0) return false;
  if (rk % 9 !== bk % 9) return false;
  const x = rk % 9;
  const y1 = Math.min((rk / 9) | 0, (bk / 9) | 0);
  const y2 = Math.max((rk / 9) | 0, (bk / 9) | 0);
  for (let y = y1 + 1; y < y2; y++) if (b[idx(x, y)]) return false;
  return true;
}

/** sq 是否被 by 方攻击（只查能打到将的类型，快） */
export function attacked(b: number[], sq: number, by: number): boolean {
  const x = sq % 9;
  const y = (sq / 9) | 0;
  const isBy = (p: number) => p !== 0 && colorOf(p) === by;
  for (const [dx, dy] of ORTH) {
    let tx = x + dx,
      ty = y + dy,
      screen = false,
      dist = 1;
    while (inBoard(tx, ty)) {
      const p = b[idx(tx, ty)];
      if (p) {
        if (!screen) {
          if (isBy(p)) {
            const t = typeOf(p);
            if (t === R) return true;
            if (t === K && dist === 1) return true;
          }
          screen = true;
        } else {
          if (isBy(p) && typeOf(p) === C) return true;
          break;
        }
      }
      tx += dx;
      ty += dy;
      dist++;
    }
  }
  // 马：马在 (x+dx,y+dy)，马腿在马往 sq 方向的第一格
  for (const [dx, dy] of [
    [1, 2],
    [-1, 2],
    [1, -2],
    [-1, -2],
    [2, 1],
    [2, -1],
    [-2, 1],
    [-2, -1],
  ]) {
    const nx = x + dx,
      ny = y + dy;
    if (!inBoard(nx, ny)) continue;
    const p = b[idx(nx, ny)];
    if (!isBy(p) || typeOf(p) !== N) continue;
    const lx = Math.abs(dx) === 2 ? nx - Math.sign(dx) : nx;
    const ly = Math.abs(dy) === 2 ? ny - Math.sign(dy) : ny;
    if (!b[idx(lx, ly)]) return true;
  }
  // 象
  for (const [dx, dy] of [
    [2, 2],
    [2, -2],
    [-2, 2],
    [-2, -2],
  ]) {
    const nx = x + dx,
      ny = y + dy;
    if (!inBoard(nx, ny)) continue;
    const p = b[idx(nx, ny)];
    if (isBy(p) && typeOf(p) === B && !b[idx(x + dx / 2, y + dy / 2)]) return true;
  }
  // 兵/卒
  const py = y + (by === 0 ? 1 : -1); // 红兵在下面往上走，黑卒在上面往下走
  if (inBoard(x, py)) {
    const p = b[idx(x, py)];
    if (isBy(p) && typeOf(p) === P) return true;
  }
  const crossed = by === 0 ? y <= 4 : y >= 5;
  if (crossed)
    for (const dx of [-1, 1]) {
      if (!inBoard(x + dx, y)) continue;
      const p = b[idx(x + dx, y)];
      if (isBy(p) && typeOf(p) === P) return true;
    }
  return false;
}

export function inCheck(b: number[], col: number): boolean {
  const kp = kingOf(b, col);
  if (kp < 0) return true;
  return attacked(b, kp, 1 - col) || kingsFacing(b);
}

const mk = (b: number[], f: number, t: number) => {
  const cap = b[t];
  const mv = b[f];
  b[t] = mv;
  b[f] = 0;
  // 走的是王就把缓存指过去，省掉一次全盘扫
  if (mv === K) kpos[0] = t;
  else if (mv === 8 + K) kpos[1] = t;
  return cap;
};
const umk = (b: number[], f: number, t: number, cap: number) => {
  const mv = b[t];
  b[f] = mv;
  b[t] = cap;
  if (mv === K) kpos[0] = f;
  else if (mv === 8 + K) kpos[1] = f;
};

function safeAfter(b: number[], f: number, t: number, col: number): boolean {
  const cap = mk(b, f, t);
  const ok = !inCheck(b, col);
  umk(b, f, t, cap);
  return ok;
}

export function legalMoves(b: number[], from: number): number[] {
  const p = b[from];
  if (!p) return [];
  const col = colorOf(p);
  return pseudoMoves(b, from).filter((to) => safeAfter(b, from, to, col));
}

export function allLegal(b: number[], col: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < 90; i++) {
    const p = b[i];
    if (!p || colorOf(p) !== col) continue;
    for (const to of pseudoMoves(b, i)) if (safeAfter(b, i, to, col)) out.push([i, to]);
  }
  return out;
}

const VAL: Record<number, number> = { 1: 10000, 2: 200, 3: 200, 4: 450, 5: 1000, 6: 500, 7: 100 };

function posBonus(t: number, x: number, y: number, col: number): number {
  const fy = col === 0 ? 9 - y : y;
  if (t === P) return fy >= 5 ? 60 + (fy - 5) * 20 : 0;
  if (t === N || t === C) return 10 - Math.abs(x - 4) * 3;
  if (t === R) return 10 - Math.abs(x - 4) * 2;
  return 0;
}

export function evaluate(b: number[], col: number): number {
  let s = 0;
  for (let i = 0; i < 90; i++) {
    const p = b[i];
    if (!p) continue;
    const t = typeOf(p);
    const v = VAL[t] + posBonus(t, i % 9, (i / 9) | 0, colorOf(p));
    s += colorOf(p) === col ? v : -v;
  }
  return s;
}

/* 排序分：被吃子价值 - 自己这枚子的价值/10（MVV-LVA）。
 * 原来只按「吃谁」排，同价值的吃子之间顺序是乱的，剪枝率低不少。 */
function scoreMove(b: number[], f: number, t: number): number {
  const cap = b[t];
  const me = VAL[typeOf(b[f])] || 0;
  return (cap ? VAL[typeOf(cap)] * 10 - me : 0);
}

export function orderMoves(b: number[], col: number): [number, number][] {
  const ms = allLegal(b, col).map((m) => ({ m, s: scoreMove(b, m[0], m[1]) }));
  ms.sort((a, c) => c.s - a.s || a.m[0] - c.m[0] || a.m[1] - c.m[1]);
  return ms.map((x) => x.m);
}

/* 只生成吃子着法：静止搜索每层都要一遍，用 allLegal 再筛等于把非吃子全部合法化一遍（
 * 每格都跑一次 inCheck），是整盘最贵的一段。这里直接按 pseudoMoves 过滤。 */
function capMoves(b: number[], col: number): [number, number][] {
  const out: [number, number][] = [];
  const sc: number[] = [];
  for (let i = 0; i < 90; i++) {
    const p = b[i];
    if (!p || colorOf(p) !== col) continue;
    for (const to of pseudoMoves(b, i)) {
      if (!b[to]) continue;
      if (!safeAfter(b, i, to, col)) continue;
      out.push([i, to]);
      sc.push(scoreMove(b, i, to));
    }
  }
  const idx = out.map((_, i) => i).sort((a, c) => sc[c] - sc[a]);
  return idx.map((i) => out[i]);
}

/* 静止搜索：只把「吃子」这条链搜干净。
 * 不这么做的话，3 层搜索会在「我先吃你一匹马」那一步就把子力加进评估，
 * 看不到对手一步就吃回来 —— 实测 AI 开局第一手就是炮二进七弃炮吃马。 */
function quiesce(b: number[], col: number, alpha: number, beta: number, d = 0): number {
  const stand = evaluate(b, col);
  if (d >= 3 || stand >= beta || nodes <= 0) return stand;
  if (stand > alpha) alpha = stand;
  const caps = capMoves(b, col);
  if (!caps.length) return stand;
  let best = stand;
  for (const [f, t] of caps) {
    const cap = mk(b, f, t);
    const v = -quiesce(b, 1 - col, -beta, -alpha, d + 1);
    umk(b, f, t, cap);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

function search(b: number[], col: number, depth: number, alpha: number, beta: number): number {
  if (depth === 0) return quiesce(b, col, alpha, beta);
  if (--nodes <= 0) return evaluate(b, col);
  const ms = orderMoves(b, col);
  if (!ms.length) return -99000 - depth;
  let best = -Infinity;
  for (const [f, t] of ms) {
    const cap = mk(b, f, t);
    const v = -search(b, 1 - col, depth - 1, -beta, -alpha);
    umk(b, f, t, cap);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

/* 每步搜索的节点上限。用节点数而不是时间：时间会随机器快慢变，
 * 联机锁步下两边算出来的着法就会不一样。 */
let nodes = 0;
export const NODE_BUDGET = 260000;

/** 同上，但把根节点的分数一起带出来：挑着法时要知道「最优到底多少分」才好比较 */
export function bestMoveV(b: number[], col: number, depth = 3): { m: [number, number]; v: number } | null {
  nodes = NODE_BUDGET;
  const ms = orderMoves(b, col);
  if (!ms.length) return null;
  const bb = b.slice();
  let best: [number, number] = ms[0];
  let alpha = -Infinity;
  for (const [f, t] of ms) {
    const cap = mk(bb, f, t);
    const v = -search(bb, 1 - col, depth - 1, -Infinity, -alpha);
    umk(bb, f, t, cap);
    if (v > alpha) {
      alpha = v;
      best = [f, t];
    }
  }
  return { m: best, v: alpha };
}

export function bestMove(b: number[], col: number, depth = 3): [number, number] | null {
  const r = bestMoveV(b, col, depth);
  return r ? r.m : null;
}

/** 挑一步：先按搜索找最好的，但如果这一步会把局面走回老样子（重复局面判和），
 *  就换成不重复的走法里最好的那一步——AI 原来会在两个格子之间来回晃，几乎每局都和棋。 */
const hashStr = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export function pickMove(st: XqState, depth = 3): [number, number] | null {
  const col = st.turn;
  const root = bestMoveV(st.board, col, depth);
  if (!root) return null;
  const first = root.m;
  // 开局抖一下：象棋没有发牌，双方又都是同一个确定性 AI，不抖的话每一盘都会走成
  // 一模一样的 159 步（实测 6 个不同种子，步数和胜法完全相同）。
  // 只在「分数和最优点差 20 以内」的几个着法里挑，随机源由 seed＋局面＋步数决定，
  // 联机锁步照样一致。
  if (st.moveNo < 6) {
    const r = rng((st.seed ^ hashStr(keyOf(st.board, col)) ^ Math.imul(st.moveNo + 1, 2654435761)) >>> 0);
    const bb2 = st.board.slice();
    const d = Math.max(1, depth - 1);
    const cand: { m: [number, number]; v: number }[] = [];
    for (const [f, t] of orderMoves(st.board, col).slice(0, 6)) {
      nodes = NODE_BUDGET >> 3;
      const cap = mk(bb2, f, t);
      const v = -search(bb2, 1 - col, d, -Infinity, Infinity);
      umk(bb2, f, t, cap);
      cand.push({ m: [f, t], v });
    }
    if (cand.length) {
      const best = Math.max(...cand.map((c) => c.v));
      // 容差按「几乎同分」取，太宽会把亏子的棋也当成等价着法挑出来
      const top = cand.filter((c) => c.v >= best - 15);
      return top[Math.floor(r() * top.length) % top.length].m;
    }
  }
  const bb = st.board.slice();
  const repAfter = (f: number, t: number) => {
    const cap = mk(bb, f, t);
    const r = st.reps[keyOf(bb, 1 - col)] || 0;
    umk(bb, f, t, cap);
    return r;
  };
  /* 中局僵持：两边都是同一个「怕亏子」的 AI，谁都不肯先交换，实测 30 局里 16 局走到
     60 回合无吃子判和，一局等于白下。quiet 过了 24 步以后，只要吃子着法不比最优差
     太多（容差随 quiet 放大），就主动吃一口把局面搅开——象棋本来就该有交换。 */
  if (st.quiet >= 24) {
    const bonus = Math.min(300, 40 + (st.quiet - 24) * 3);
    const bb3 = st.board.slice();
    let capBest: [number, number] | null = null;
    let capV = -Infinity;
    for (const [f, t] of capMoves(st.board, col)) {
      if (repAfter(f, t) > 0) continue;
      nodes = NODE_BUDGET >> 1;
      const c2 = mk(bb3, f, t);
      const v = -search(bb3, 1 - col, depth - 1, -Infinity, Infinity);
      umk(bb3, f, t, c2);
      if (v > capV) {
        capV = v;
        capBest = [f, t];
      }
    }
    if (capBest && capV >= root.v - bonus) return capBest;
  }
  /* 僵持到 40 步还打不起来，说明两边都在死守。这时候按种子在前 8 个着法里挑
     一个分差 50 以内、且不会重复局面的走，强行把局面搅开——纯最优解只会让双方
     原样兜圈子（实测同种子 12 局一对一对照，不动等于一局不输不赢地耗完 60 回合）。 */
  if (st.quiet >= 40) {
    const r = rng((st.seed ^ hashStr(keyOf(st.board, col)) ^ Math.imul(st.moveNo + 1, 40503)) >>> 0);
    const cand: { m: [number, number]; v: number }[] = [];
    const bb4 = st.board.slice();
    for (const [f, t] of orderMoves(st.board, col).slice(0, 8)) {
      if (repAfter(f, t) > 0) continue;
      nodes = NODE_BUDGET >> 2;
      const c4 = mk(bb4, f, t);
      const v = -search(bb4, 1 - col, Math.max(1, depth - 2), -Infinity, Infinity);
      umk(bb4, f, t, c4);
      cand.push({ m: [f, t], v });
    }
    if (cand.length > 1) {
      const bestV = Math.max(...cand.map((c) => c.v));
      const top = cand.filter((c) => c.v >= bestV - 50);
      return top[Math.floor(r() * top.length) % top.length].m;
    }
  }
  if (repAfter(first[0], first[1]) === 0) return first;
  let alt: [number, number] | null = null;
  let bs = -Infinity;
  // 换着法的时候也要按同样的层数算，只看一层会把好棋换掉
  const d = depth > 1 ? depth - 1 : 1;
  for (const [f, t] of orderMoves(st.board, col)) {
    if (repAfter(f, t) > 0) continue;
    const cap = mk(bb, f, t);
    const v = -search(bb, 1 - col, d, -Infinity, Infinity);
    umk(bb, f, t, cap);
    if (v > bs) {
      bs = v;
      alt = [f, t];
    }
  }
  if (alt) return alt;
  return first;
}

/** 同一局面第三次出现时怎么判：这一段里某一方每步都在将军，就是长将，判他负；
 *  两边都在将（极少见）或者没人连将，就按三次重复局面作和。 */
export function repetitionResult(hist: { k: string; by: number; chk: number }[], k: string): { winner: number; reason: string } {
  const first = hist.findIndex((h) => h.k === k);
  const perp: number[] = [];
  for (const side of [0, 1]) {
    let mine = 0;
    let checks = 0;
    for (let i = (first < 0 ? 0 : first) + 1; i < hist.length; i++) {
      const h = hist[i];
      if (h.by !== side) continue;
      mine++;
      if (h.chk === 1 - side) checks++;
    }
    if (mine > 0 && checks === mine) perp.push(side);
  }
  if (perp.length === 1) return { winner: 1 - perp[0], reason: '长将判负' };
  return { winner: 2, reason: '三次重复局面' };
}

export interface XqState {
  board: number[];
  turn: number;
  last: { from: number; to: number; cap?: boolean } | null;
  /** 中文记谱的走子记录，一步一条 */
  notes: { no: number; seat: number; txt: string }[];
  moveNo: number;
  quiet: number;
  reps: Record<string, number>;
  /** 每一步之后的局面号、走子方、被将方（-1 表示没将军），用来判长将 */
  hist: { k: string; by: number; chk: number }[];
  phase: 'play' | 'over';
  winner: number; // -1 未定，0 红胜，1 黑胜，2 和棋
  reason: string;
  check: boolean;
  /** 这一局的种子：象棋没有发牌，AI 得靠它抖出不同的开局 */
  seed: number;
}

const keyOf = (b: number[], turn: number) => b.join(',') + '|' + turn;

export function create(cfg: GameCfg): { state: XqState; flow: Flow } {
  const st: XqState = {
    board: START.slice(),
    turn: 0,
    last: null,
    notes: [],
    moveNo: 0,
    quiet: 0,
    reps: {},
    hist: [],
    phase: 'play',
    winner: -1,
    reason: '',
    check: false,
    seed: (cfg?.seed ?? 0) >>> 0,
  };

  function* run(): Flow {
    st.reps[keyOf(st.board, st.turn)] = 1;
    st.hist.push({ k: keyOf(st.board, st.turn), by: -1, chk: -1 });
    for (;;) {
      const col = st.turn;
      const legal = allLegal(st.board, col);
      st.check = inCheck(st.board, col);
      if (!legal.length) {
        st.phase = 'over';
        st.winner = 1 - col;
        st.reason = st.check ? '绝杀' : '困毙';
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      const ans: any = yield ask({ t: 'move', seat: col, d: { check: st.check } });
      const from = Array.isArray(ans) ? ans[0] : -1;
      const to = Array.isArray(ans) ? ans[1] : -1;
      let mv = legal.find(([f, t]) => f === from && t === to) || null;
      if (!mv) mv = bestMove(st.board, col, 2) || legal[0];
      const captured = st.board[mv[1]] !== 0;
      const note = notate(st.board, mv[0], mv[1]);
      st.board[mv[1]] = st.board[mv[0]];
      st.board[mv[0]] = 0;
      st.last = { from: mv[0], to: mv[1], cap: captured };
      st.notes.push({ no: st.moveNo + 1, seat: col, txt: note + (captured ? '（吃）' : '') });
      st.moveNo++;
      st.quiet = captured ? 0 : st.quiet + 1;
      st.turn = 1 - col;
      yield say({ ev: 'move', from: mv[0], to: mv[1], seat: col, no: st.moveNo });

      const k = keyOf(st.board, st.turn);
      st.reps[k] = (st.reps[k] || 0) + 1;
      const oppLegal = allLegal(st.board, st.turn);
      const oppCheck = inCheck(st.board, st.turn);
      st.hist.push({ k, by: col, chk: oppCheck ? st.turn : -1 });
      if (!oppLegal.length) {
        st.phase = 'over';
        st.winner = col;
        st.reason = oppCheck ? '绝杀' : '困毙';
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      if (st.reps[k] >= 3) {
        const verdict = repetitionResult(st.hist, k);
        st.phase = 'over';
        st.winner = verdict.winner;
        st.reason = verdict.reason;
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      if (st.quiet >= 120) {
        st.phase = 'over';
        st.winner = 2;
        st.reason = '60回合无吃子';
        yield say({ ev: 'over', winner: 2, reason: st.reason });
        return;
      }
    }
  }

  return { state: st, flow: run() };
}

/** 被将军那一方的将/帅在哪儿（找不到就给 -1） */
function kingAt(board: number[], side: number): number {
  const k = 1 + side * 8;
  for (let i = 0; i < 90; i++) if (board[i] === k) return i;
  return -1;
}

export function view(st: XqState, seat: number) {
  return {
    game: 'xiangqi',
    board: st.board,
    // 将军时把王的格子也告诉界面，好让那一格红闪
    checkSeat: st.check ? st.turn : -1,
    checkKing: st.check ? kingAt(st.board, st.turn) : -1,
    turn: st.turn,
    seat,
    last: st.last,
    notes: st.notes,
    check: st.check,
    phase: st.phase,
    winner: st.winner,
    reason: st.reason,
  };
}

export const xiangqi: GameDef = {
  id: 'xiangqi',
  name: '象棋',
  min: 2,
  max: 2,
  desc: '红先黑后，绝杀或困毙获胜',
  create,
  view,
  ai: (st: XqState, a: Ask) => pickMove(st, 3) || [-1, -1],
  auto: (st: XqState, a: Ask) => pickMove(st, 2) || orderMoves(st.board, a.seat)[0] || [-1, -1],
};
