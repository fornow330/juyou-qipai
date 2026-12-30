import { rng, shuffle, type Rng } from '../../core/rng';
import { ask, say, type Flow } from '../../core/flow';
import type { Ask } from '../../core/flow';
import type { GameCfg, GameDef } from '../../core/session';

/* 二人军棋（陆战棋）：5 列 × 12 行。
 * 座位 0 = 下方红方（行 6..11），座位 1 = 上方黑方（行 0..5）。
 * 每方 25 子：司令1 军长1 师长2 旅长2 团长2 营长2 连長3 排长3 工兵3 炸弹2 地雷3 军旗1。 */

export const W = 5;
export const H = 12;

export const T = {
  Siling: 1,
  Junzhang: 2,
  Shizhang: 3,
  Lvzhang: 4,
  Tuanzhang: 5,
  Yingzhang: 6,
  Lianzhang: 7,
  Paizhang: 8,
  Gongbing: 9,
  Zhadan: 10,
  Dilei: 11,
  Junqi: 12,
} as const;

export const T_NAME: Record<number, string> = {
  1: '司令',
  2: '军长',
  3: '师长',
  4: '旅长',
  5: '团长',
  6: '营长',
  7: '连长',
  8: '排长',
  9: '工兵',
  10: '炸弹',
  11: '地雷',
  12: '军旗',
};

export const PIECES = [T.Siling, T.Junzhang, T.Shizhang, T.Shizhang, T.Lvzhang, T.Lvzhang, T.Tuanzhang, T.Tuanzhang, T.Yingzhang, T.Yingzhang, T.Lianzhang, T.Lianzhang, T.Lianzhang, T.Paizhang, T.Paizhang, T.Paizhang, T.Gongbing, T.Gongbing, T.Gongbing, T.Zhadan, T.Zhadan, T.Dilei, T.Dilei, T.Dilei, T.Junqi];

export const cell = (x: number, y: number) => y * W + x;
export const cx = (c: number) => c % W;
export const cy = (c: number) => (c / W) | 0;

/** 把「自己这一方」的局部坐标（0=底线，5=前线）换成棋盘坐标 */
export const gx = (x: number, lr: number, seat: number) => cell(x, seat === 0 ? 11 - lr : lr);
export const localRow = (y: number, seat: number) => (seat === 0 ? 11 - y : y);

export const HQ = [cell(1, 11) , cell(3, 11)], HQ2 = [cell(1, 0), cell(3, 0)];
// 行营在每方第 3、4、5 排（局部行 2/3/4），摆成梅花形；第 2 排是铁路横线，行营不能压在上面
export const CAMP_LOCAL: [number, number][] = [
  [1, 2],
  [3, 2],
  [2, 3],
  [1, 4],
  [3, 4],
];

export function camps(seat: number): number[] {
  return CAMP_LOCAL.map(([x, lr]) => gx(x, lr, seat));
}
export const ALL_CAMPS = [...camps(0), ...camps(1)];

export function isCamp(c: number): boolean {
  return ALL_CAMPS.includes(c);
}
export function isHQ(c: number): boolean {
  return HQ.includes(c) || HQ2.includes(c);
}
export function hqOf(seat: number): number[] {
  return seat === 0 ? HQ : HQ2;
}
export function ownCells(seat: number): number[] {
  const out: number[] = [];
  for (let y = seat === 0 ? 6 : 0; y <= (seat === 0 ? 11 : 5); y++)
    for (let x = 0; x < W; x++) out.push(cell(x, y));
  return out;
}

/** 铁路格：行 1/5/6/10 全部、列 0/4 全部、列 2 的行 1..10。
 *  行营格一律不算铁路格——第 4 排那两个行营正压在中间竖线上，铁路到那里就断。 */
export function isRail(c: number): boolean {
  if (isCamp(c)) return false;
  const x = cx(c),
    y = cy(c);
  if (y === 1 || y === 5 || y === 6 || y === 10) return true;
  if (x === 0 || x === 4) return true;
  if (x === 2 && y >= 1 && y <= 10) return true;
  return false;
}

export function roadNeighbors(c: number): number[] {
  const x = cx(c),
    y = cy(c);
  const out: number[] = [];
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const nx = x + dx,
      ny = y + dy;
    if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
    out.push(cell(nx, ny));
  }
  // 斜线：行营的四个斜角
  for (const [dx, dy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ]) {
    const nx = x + dx,
      ny = y + dy;
    if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
    const n = cell(nx, ny);
    if (isCamp(n) || isCamp(c)) out.push(n);
  }
  return out;
}

export interface Piece {
  o: number; // 归属座位
  t: number; // 类型
  c: number; // 所在格
  dead: boolean;
  rev: boolean; // 对方是否已看到（被吃、被炸、进过大本营等）
}

export interface JqState {
  seed: number;
  pieces: Piece[];
  turn: number;
  last: { from: number; to: number; by: number; text: string; t: number; rev: boolean } | null;
  phase: 'setup' | 'play' | 'over';
  winner: number;
  reason: string;
  quiet: number;
  log: string[];
  /** 阵亡棋子（含谁的、什么子、死在哪格），打完能回看损失了什么 */
  dead: { o: number; t: number; c: number }[];
}

const rank = (t: number) => (t >= 1 && t <= 9 ? t : 99);
const at = (st: JqState, c: number) => st.pieces.find((p) => !p.dead && p.c === c);

export function legalMoves(st: JqState, seat: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const p of st.pieces) {
    if (p.dead || p.o !== seat) continue;
    if (p.t === T.Dilei || p.t === T.Junqi) continue;
    if (isHQ(p.c)) continue; // 进了大本营的棋子不能再动
    for (const to of dests(st, p)) out.push({ from: p.c, to });
  }
  return out;
}

function lineClear(st: JqState, a: number, b: number): boolean {
  const ax = cx(a),
    ay = cy(a),
    bx = cx(b),
    by = cy(b);
  // 行营不是铁路格：铁路上既不能穿过行营，也不能停在行营里
  if (isCamp(b)) return false;
  if (ax === bx) {
    const step = Math.sign(by - ay);
    for (let y = ay + step; y !== by; y += step) {
      const c = cell(ax, y);
      if (isCamp(c) || at(st, c)) return false;
    }
    return true;
  }
  if (ay === by) {
    const step = Math.sign(bx - ax);
    for (let x = ax + step; x !== bx; x += step) {
      const c = cell(x, ay);
      if (isCamp(c) || at(st, c)) return false;
    }
    return true;
  }
  return false;
}

/** 铁路上能不能直着走过去（不能拐弯） */
function railStraight(a: number, b: number): boolean {
  if (!isRail(a) || !isRail(b)) return false;
  const ax = cx(a),
    ay = cy(a),
    bx = cx(b),
    by = cy(b);
  if (ax === bx) return [0, 2, 4].includes(ax);
  if (ay === by) return [1, 5, 6, 10].includes(ay);
  return false;
}

function dests(st: JqState, p: Piece): number[] {
  const from = p.c;
  const set = new Set<number>();
  const can = (c: number) => {
    const q = at(st, c);
    if (q && q.o === p.o) return false;
    if (isCamp(c) && q) return false; // 行营只能一人
    // 大本营只冻结移动、不提供保护：军旗被攻到即夺，假营里的子照样能被吃
    if (hqOf(p.o).includes(c)) return false; // 自己的大本营进不去（进去就出不来了）
    return true;
  };
  // 公路一步
  for (const n of roadNeighbors(from)) if (can(n)) set.add(n);
  // 铁路。行营不是铁路格：站在行营里的棋子只能按公路走一步，
  // 否则把子塞进中间那个行营，下一手就能顺着中间那道铁路飞进对方阵地。
  if (isRail(from) && !isCamp(from)) {
    if (p.t === T.Gongbing) {
      // 工兵可以拐弯
      const seen = new Set([from]);
      const q = [from];
      while (q.length) {
        const cur = q.shift()!;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nx = cx(cur) + dx,
            ny = cy(cur) + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const n = cell(nx, ny);
          if (!isRail(n) || isCamp(n) || seen.has(n) || !railStraight(cur, n)) continue;
          seen.add(n);
          const occ = at(st, n);
          if (!occ) q.push(n);
          if (can(n)) set.add(n);
        }
      }
    } else {
      for (let c = 0; c < W * H; c++) {
        if (c === from) continue;
        if (!railStraight(from, c)) continue;
        if (!lineClear(st, from, c)) continue;
        if (can(c)) set.add(c);
      }
    }
  }
  set.delete(from);
  return [...set];
}

type Outcome = 'atk' | 'both' | 'def';

function battle(a: Piece, d: Piece): { out: Outcome; text: string } {
  const an = T_NAME[a.t],
    dn = T_NAME[d.t];
  // 军旗：碰到就夺得
  if (d.t === T.Junqi) return { out: 'atk', text: `${an} 夺得 军旗` };
  // 炸弹：跟谁碰都同归于尽
  if (a.t === T.Zhadan) return { out: 'both', text: `${an} 撞上 ${dn}，同归于尽` };
  if (d.t === T.Zhadan) return { out: 'both', text: `${an} 撞上 ${dn}，同归于尽` };
  // 地雷：只有工兵能挖掉，别的棋子碰上去自己死、地雷留着
  if (d.t === T.Dilei) {
    if (a.t === T.Gongbing) return { out: 'atk', text: '工兵挖掉地雷' };
    return { out: 'def', text: `${an} 踩到地雷，阵亡` };
  }
  if (rank(a.t) === rank(d.t)) return { out: 'both', text: `${an} 与 ${dn} 同归于尽` };
  if (rank(a.t) < rank(d.t)) return { out: 'atk', text: `${an} 吃掉 ${dn}` };
  return { out: 'def', text: `${an} 被 ${dn} 吃掉` };
}

/** 司令阵亡后，这一方的军旗亮出来（军棋老规矩） */
function revealFlag(st: JqState, seat: number) {
  const flag = st.pieces.find((p) => !p.dead && p.o === seat && p.t === T.Junqi);
  if (flag) flag.rev = true;
}

export function applyMove(st: JqState, from: number, to: number): string {
  const p = at(st, from)!;
  const d = at(st, to);
  let text = '';
  if (!d) {
    p.c = to;
    // 只报坐标：暗棋走动不能把棋子种类写进公开的日志里
    // 「第5列第8行」比「第8行5列」好读，也和棋盘上横看列、竖看行的习惯一致
    text = `第${cx(from) + 1}列第${cy(from) + 1}行 → 第${cx(to) + 1}列第${cy(to) + 1}行`;
  } else {
    const r = battle(p, d);
    // 交过手的棋子双方都亮明
    p.rev = true;
    d.rev = true;
    if (r.out === 'atk') {
      d.dead = true;
      p.c = to;
      if (d.t === T.Junqi) {
        st.phase = 'over';
        st.winner = p.o;
        st.reason = '夺得军旗';
      }
    } else if (r.out === 'both') {
      d.dead = true;
      p.dead = true;
    } else {
      // 防守方赢：攻击方死，地雷之类的守方留在原地
      p.dead = true;
    }
    if (p.dead && p.t === T.Siling) revealFlag(st, p.o);
    if (d.dead && d.t === T.Siling) revealFlag(st, d.o);
    text = r.text;
    st.quiet = 0;
  }
  if (!p.dead && isHQ(p.c)) p.rev = true;
  // 带上棋子和「是否已亮明」：自己走子当然知道自己是什么子，
  // 敌方没亮明的子不能借上一步提示泄出去
  st.last = { from, to, by: p.o, text, t: p.t, rev: p.rev };
  // 死在交战那一格（同归于尽两个都记在这一格）
  if (p.dead) st.dead.push({ o: p.o, t: p.t, c: to });
  if (d && d.dead) st.dead.push({ o: d.o, t: d.t, c: to });
  st.log.push(text);
  if (st.log.length > 40) st.log.shift();
  return text;
}

function noMoves(st: JqState, seat: number): boolean {
  return legalMoves(st, seat).length === 0;
}

/* ---------------- 随机布局 ---------------- */

export function randomSetup(r: Rng, seat: number): { c: number; t: number }[] {
  const cells = ownCells(seat).filter((c) => !isCamp(c));
  const hqs = hqOf(seat);
  const flagCell = hqs[Math.floor(r() * 2)];
  const otherHq = hqs[0] === flagCell ? hqs[1] : hqs[0];
  const out: { c: number; t: number }[] = [];
  const used = new Set<number>([flagCell, otherHq]);
  out.push({ c: flagCell, t: T.Junqi });
  out.push({ c: otherHq, t: T.Dilei });
  const backRows = cells.filter((c) => localRow(cy(c), seat) <= 1 && !used.has(c));
  // 地雷护旗：一颗雷放在军旗正前方（大本营唯一的正面入口），另一颗在底线随机
  const frontOfFlag = cell(cx(flagCell), seat === 0 ? 10 : 1);
  const mines = backRows.includes(frontOfFlag)
    ? [frontOfFlag, ...shuffle(r, backRows.filter((c) => c !== frontOfFlag)).slice(0, 1)]
    : shuffle(r, backRows).slice(0, 2);
  for (const c of mines) {
    used.add(c);
    out.push({ c, t: T.Dilei });
  }
  const frontRow = cells.filter((c) => localRow(cy(c), seat) === 5);
  const rest = cells.filter((c) => !used.has(c));
  const bombs = shuffle(
    r,
    rest.filter((c) => !frontRow.includes(c)),
  ).slice(0, 2);
  for (const c of bombs) {
    used.add(c);
    out.push({ c, t: T.Zhadan });
  }
  const remain = shuffle(
    r,
    PIECES.filter((t) => t !== T.Junqi && t !== T.Dilei && t !== T.Zhadan),
  );
  const free = shuffle(
    r,
    cells.filter((c) => !used.has(c)),
  );
  remain.forEach((t, i) => out.push({ c: free[i], t }));
  return out;
}

/** 布阵哪里不合规：合规返回空串。UI 拿它在「确认布阵」前先拦一道，
 *  免得玩家摆了半天，提交上去被引擎静默换成随机阵（以前就是这样，白摆）。 */
export function setupProblem(list: { c: number; t: number }[], seat: number): string {
  if (!Array.isArray(list) || list.length !== 25) return '棋子数量不对（要 25 枚）';
  const mine = new Set(ownCells(seat).filter((c) => !isCamp(c)));
  const seen = new Set<number>();
  const types: number[] = [];
  for (const it of list) {
    if (!it || !mine.has(it.c) || seen.has(it.c)) return '有棋子放在了行营里或者两枚叠在一格';
    if (!(PIECES as number[]).includes(it.t)) return '棋子种类不对';
    if (it.t === T.Dilei && localRow(cy(it.c), seat) > 1) return '地雷只能放最后两排';
    if (it.t === T.Junqi && !hqOf(seat).includes(it.c)) return '军旗必须放在大本营';
    // 炸弹不能放前线第一排（电脑布阵一直守着这条，人手摆也不能例外）
    if (it.t === T.Zhadan && localRow(cy(it.c), seat) === 5) return '炸弹不能放前线第一排';
    // 大本营里的子再也动不了，只允许军旗和地雷
    if (isHQ(it.c) && it.t !== T.Junqi && it.t !== T.Dilei) return '大本营只放得下军旗和地雷';
    seen.add(it.c);
    types.push(it.t);
  }
  const want = PIECES.slice().sort().join();
  if (types.sort().join() !== want) return '棋子配比不对（司令1军长1…军旗1）';
  return '';
}

function validSetup(list: { c: number; t: number }[], seat: number): boolean {
  return setupProblem(list, seat) === '';
}

/* ---------------- 电脑 ---------------- */

function aiSetup(st: JqState, seat: number): { c: number; t: number }[] {
  // 种子要跟这一局绑在一起：以前用 pieces.length 算，每局布阵都一模一样，对手背几天就摸透了
  const r: Rng = rng((st.seed >>> 0) ^ (seat * 2654435761) ^ 0x9e3779b9);
  return randomSetup(r, seat);
}

function aiMove(st: JqState, seat: number): { from: number; to: number } {
  const ms = legalMoves(st, seat);
  if (!ms.length) return { from: -1, to: -1 };
  const home0 = seat === 0 ? 11 : 0;
  const guards = st.pieces.filter((p) => !p.dead && p.o === seat && Math.abs(cy(p.c) - home0) <= 3).length;
  const scored = ms.map((m) => {
    const p = at(st, m.from)!;
    const d = at(st, m.to);
    let v = 0;
    if (d) {
      // 打未知的敌人：小棋试探，大棋少冒险（没亮明的子不能按真实种类算，不然就是偷看）
      // 对方已经亮明的子要按真规则算账：以前一律走 rank 比较，地雷和炸弹的 rank 是 99，
      // 结果电脑认定「我比他大」，冲着明雷、明炸弹一头撞上去送死。
      if (d.rev && d.t === T.Junqi) v += 1000;
      else if (d.rev && d.t === T.Dilei) v += p.t === T.Gongbing ? 40 : -80;
      else if (d.rev && d.t === T.Zhadan) v += p.t === T.Zhadan ? 0 : -80;
      else if (p.t === T.Zhadan) v += 25; // 自己的炸弹本来就是拿去换子的
      else if (d.rev) v += rank(p.t) < rank(d.t) ? 30 : -20;
      // 打未知子：小棋试探、大棋少冒险。安静太久时把试探的分量放大——
      // 原来固定 4/12 分压不过「往前压 + 朝大本营挤」的位置分，两边就在河界两头绕，
      // 实测 40 局里 3 局磨到 160 步判和
      else v += (p.t >= 7 ? 12 : 4) * (1 + Math.min(2, st.quiet * 0.02));
    } else {
      const dir = seat === 0 ? -1 : 1;
      // 往前压。越到后期越要压得狠：两边都守着半场互相绕的话，
      // 160 步都打不出一场战斗，只能判和（实测八局里三局这么收场）。
      const push = 0.6 + Math.min(2.4, st.quiet * 0.022);
      v += (cy(m.to) - cy(m.from)) * dir * push;
      if (isCamp(m.to)) v += 3;
      // 过了河就加分：军棋本来就是冲对方大本营的棋
      if ((seat === 0 && cy(m.to) <= 5) || (seat === 1 && cy(m.to) >= 6)) v += 3 + Math.min(4, st.quiet * 0.03);
      // 朝对方大本营压：AI 推不出军旗摆在哪一个，但玩家都知道就在那两个大本营里。
      // 不加这条，电脑只会在河两边来回溜达，一局能磨到五百步还不打一仗。
      const foeHq = hqOf(1 - seat);
      const dHq = (c: number) => Math.min(...foeHq.map((h) => Math.abs(cx(h) - cx(c)) + Math.abs(cy(h) - cy(c))));
      v += (dHq(m.from) - dHq(m.to)) * (0.8 + Math.min(2, st.quiet * 0.02));
      // 守家：别把大本营附近的人都调空，不然对方一路压到底就夺旗
      const dFrom = Math.abs(cy(m.from) - home0);
      const dTo = Math.abs(cy(m.to) - home0);
      // 只留三四个子看家，剩下的照常往前压，不然两边都不肯出门，整局拖成和棋
      if (dFrom <= 3 && dTo > 3 && guards <= 3) v -= st.quiet > 70 ? 3 : 9;
      if (dFrom > 3 && dTo <= 3) v += 4;
    }
    return { m, v };
  });
  scored.sort((a, b) => b.v - a.v);
  return scored[0].m;
}

/* ---------------- 一局 ---------------- */

export function create(cfg: GameCfg): { state: JqState; flow: Flow } {
  const st: JqState = {
    seed: cfg.seed >>> 0,
    pieces: [],
    turn: 0,
    last: null,
    phase: 'setup',
    winner: -1,
    reason: '',
    quiet: 0,
    log: [],
    dead: [],
  };
  const r = rng(cfg.seed);

  function* run(): Flow {
    // 布局
    for (let s = 0; s < 2; s++) {
      const ans: any = yield ask({ t: 'setup', seat: s });
      let list = ans;
      if (!validSetup(list, s)) {
        // 走到这里说明客户端没拦住（联机端直接调了 answer）。别静默吞掉，
        // 记一笔到对局日志里，双方复盘时能看出这局的阵是被换过的
        st.log.push(`第${s + 1}家布阵不合规（${setupProblem(list, s) || '未知原因'}），已自动换阵`);
        list = randomSetup(r, s);
      }
      for (const it of list) st.pieces.push({ o: s, t: it.t, c: it.c, dead: false, rev: false });
      yield say({ ev: 'ready', seat: s });
    }
    yield say({ ev: 'begin' });
    st.phase = 'play';
    st.turn = 0;

    for (;;) {
      const seat = st.turn;
      const legal = legalMoves(st, seat);
      if (!legal.length) {
        st.phase = 'over';
        st.winner = 1 - seat;
        st.reason = '无子可动';
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      const ans: any = yield ask({ t: 'move', seat });
      let mv = null;
      if (ans && typeof ans === 'object') {
        mv = legal.find((m) => m.from === ans.from && m.to === ans.to) || null;
      }
      if (!mv) mv = aiMove(st, seat);
      if (!mv || mv.from < 0) {
        st.phase = 'over';
        st.winner = 1 - seat;
        st.reason = '无子可动';
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      const text = applyMove(st, mv.from, mv.to);
      st.quiet++;
      yield say({ ev: 'move', from: mv.from, to: mv.to, seat, text });
      if ((st.phase as string) === 'over') {
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      const opp = 1 - seat;
      if (noMoves(st, opp)) {
        st.phase = 'over';
        st.winner = seat;
        st.reason = '对方无子可动';
        yield say({ ev: 'over', winner: st.winner, reason: st.reason });
        return;
      }
      if (st.quiet >= 160) {
        st.phase = 'over';
        st.winner = 2;
        st.reason = '长时间无战斗，判和';
        yield say({ ev: 'over', winner: 2, reason: st.reason });
        return;
      }
      st.turn = opp;
    }
  }

  return { state: st, flow: run() };
}

export function view(st: JqState, seat: number) {
  const cells = new Array(W * H).fill(null);
  // 收局了就把整盘亮开：以前打完还留一堆「?」，复盘时看不出自己到底是被什么吃掉的
  const over = st.phase === 'over';
  for (const p of st.pieces) {
    if (p.dead) continue;
    const hidden = !over && p.o !== seat && !p.rev;
    cells[p.c] = { o: p.o, t: hidden ? 0 : p.t, hidden };
  }
  return {
    game: 'junqi',
    cells,
    turn: st.turn,
    seat,
    phase: st.phase,
    winner: st.winner,
    reason: st.reason,
    last: st.last
      ? { ...st.last, t: st.last.by === seat || st.last.rev ? st.last.t : -1 }
      : null,
    log: st.log,
    dead: st.dead,
    alive: [0, 1].map((o) => st.pieces.filter((p) => !p.dead && p.o === o).length),
    moves: st.phase === 'play' && st.turn === seat ? legalMoves(st, seat) : [],
  };
}

export const junqi: GameDef = {
  id: 'junqi',
  name: '军棋',
  min: 2,
  max: 2,
  desc: '二人民棋，夺军旗获胜',
  create,
  view,
  ai: (st: JqState, a: Ask) => (a.t === 'setup' ? aiSetup(st, a.seat) : aiMove(st, a.seat)),
  auto: (st: JqState, a: Ask) => {
    if (a.t === 'setup') return aiSetup(st, a.seat);
    const ms = legalMoves(st, a.seat);
    return ms[0] || { from: -1, to: -1 };
  },
};
