import { rng, shuffle, type Rng } from '../../core/rng';
import { ask, say, type Flow } from '../../core/flow';
import type { Ask } from '../../core/flow';
import type { GameCfg, GameDef } from '../../core/session';

/* 血流成河换三张（四川麻将）：
 * 108 张（万筒条 1-9 各四张），四人，换三张 → 定缺 → 摸打，碰/杠/胡。
 * 血流成河：胡牌不退场，接着摸打，同一手牌可以多次胡，一炮也能多响，
 * 一直打到牌墙摸完才结算。
 * 牌编码 0..26：花色 = ⌊t/9⌋（0万 1筒 2条），点数 = t%9+1。 */

export const SUITS = ['万', '筒', '条'];
export const tileName = (t: number) => (t < 0 ? '' : `${t % 9 + 1}${SUITS[Math.floor(t / 9)]}`);
export const suitOf = (t: number) => Math.floor(t / 9);

export interface Meld {
  t: 'peng' | 'gang' | 'angang' | 'bugang';
  tile: number;
  from: number;
}

export interface WinInfo {
  seat: number;
  from: number; // -1 自摸
  fan: number;
  points: number;
  names: string[];
  tiles: number[];
  /** 番型明细：每一项加了几番，加起来正好等于 fan（含底番 1），结算层据此展开 */
  items: { name: string; add: number }[];
}

export interface MjState {
  wall: number[];
  hands: number[][];
  melds: Meld[][];
  discards: number[][];
  /** 每家最近一次动作的气泡（换三张/定缺/碰杠胡过），打牌就清掉 */
  acts: (string | null)[];
  missing: number[];
  dealer: number;
  turn: number;
  phase: 'swap' | 'que' | 'play' | 'over';
  dir: 0 | 1 | 2; // 0 下家 1 对家 2 上家（换三张方向）
  lastDiscard: { seat: number; tile: number } | null;
  drawn: number;
  wins: WinInfo[];
  scores: number[];
  log: string[];
  gangFlag: boolean; // 刚杠完摸的牌（杠上花）
  /** 每一笔分的去向，结算面板用它把账说明白（也是自查用）。
   *  gid 把「一头收、几头赔」的同一笔交易绑在一起：结算面板要按笔列账，
   *  只按「谁+种类」汇总会把三个杠的赔款揉成一行，玩家怎么加都对不上。 */
  ledger: { seat: number; d: number; why: string; gid?: number }[];
  /** 杠分/赔付事件的流水号，用来生成 ledger 上的 gid */
  gid?: number;
  /** 收局原因：牌墙摸完有胡 / 牌墙摸完无人胡但有赔分 / 纯粹的流局，结算面板直接引用 */
  reason: string;
}

/* ---------------- 牌型 ---------------- */

function toCounts(tiles: number[]): number[] {
  const c = new Array(27).fill(0);
  for (const t of tiles) c[t]++;
  return c;
}

function formSets(c: number[], sets: number): boolean {
  if (sets === 0) return c.every((x) => x === 0);
  let i = c.findIndex((x) => x > 0);
  if (i < 0) return false;
  if (c[i] >= 3) {
    c[i] -= 3;
    if (formSets(c, sets - 1)) {
      c[i] += 3;
      return true;
    }
    c[i] += 3;
  }
  const r = i % 9;
  if (r <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--;
    c[i + 1]--;
    c[i + 2]--;
    if (formSets(c, sets - 1)) {
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
      return true;
    }
    c[i]++;
    c[i + 1]++;
    c[i + 2]++;
  }
  return false;
}

/** 能不能胡（不含缺门检查） */
export function canFormWin(tiles: number[], meldCount: number): boolean {
  const n = tiles.length;
  if ((n - 2) % 3 !== 0) return false;
  const sets = 4 - meldCount;
  if ((n - 2) / 3 !== sets) return false;
  const c = toCounts(tiles);
  // 七对（只在没有副露时）
  if (meldCount === 0 && n === 14 && c.every((x) => x % 2 === 0)) return true;
  for (let i = 0; i < 27; i++) {
    if (c[i] >= 2) {
      c[i] -= 2;
      const ok = formSets(c, sets);
      c[i] += 2;
      if (ok) return true;
    }
  }
  return false;
}

export function isSevenPairs(tiles: number[], meldCount: number): boolean {
  if (meldCount) return false;
  const c = toCounts(tiles);
  return tiles.length === 14 && c.every((x) => x % 2 === 0);
}

/** 胡牌：缺门必须打完，且牌型成立 */
/** 从手牌里精确拿走 n 张 tile；不够就不动，返回 false（避免 splice(-1,1) 删错牌） */
function takeN(hand: number[], tile: number, n: number): boolean {
  const idx: number[] = [];
  for (let i = 0; i < hand.length && idx.length < n; i++) if (hand[i] === tile) idx.push(i);
  if (idx.length < n) return false;
  for (let k = idx.length - 1; k >= 0; k--) hand.splice(idx[k], 1);
  return true;
}

export function canHu(hand: number[], melds: Meld[], missing: number, extra?: number): boolean {
  if (missing < 0) return false;
  const all = extra === undefined ? hand.slice() : [...hand, extra];
  if (all.some((t) => suitOf(t) === missing)) return false;
  if (melds.some((m) => suitOf(m.tile) === missing)) return false;
  return canFormWin(all, melds.length);
}

export function fanOf(
  hand: number[],
  melds: Meld[],
  selfDraw: boolean,
  gangFlower: boolean,
  rob: boolean,
  extra?: number,
): { fan: number; names: string[]; items: { name: string; add: number }[] } {
  // 点炮/抢杠胡的那张牌不在手里，但算番必须带上它：
  // 以前漏了这张，七对、金钩钓、根 全都会少算，分就跟着算错
  const winHand = extra === undefined ? hand : [...hand, extra].sort((a, b) => a - b);
  const names: string[] = [];
  // 底番 1 也算进明细里，这样面板上逐项相加能跟总分对上，不会让人怀疑算错
  const items: { name: string; add: number }[] = [{ name: '起胡底番', add: 1 }];
  let fan = 1;
  const add = (n: string, v: number) => {
    fan += v;
    names.push(n);
    items.push({ name: n, add: v });
  };
  const all = [
    ...winHand,
    ...melds.flatMap((m) => (m.t === 'peng' ? [m.tile, m.tile, m.tile] : [m.tile, m.tile, m.tile, m.tile])),
  ];
  const c = toCounts(all);
  const seven = isSevenPairs(winHand, melds.length);
  const dragon = seven && c.some((x) => x === 4);
  if (dragon) {
    add('龙七对', 8);
  } else if (seven) {
    add('七对', 4);
  } else if (isAllTriplets(winHand)) {
    // 对对胡：手上没有顺子
    add('对对胡', 2);
  } else {
    names.push('平胡');
  }
  const suitsInPlay = new Set(all.map(suitOf));
  if (suitsInPlay.size === 1) add('清一色', 4);
  if (winHand.length <= 2 && melds.length === 4) add('金钩钓', 4);
  let roots = 0;
  for (const x of c) if (x === 4) roots++;
  if (roots) add(`根×${roots}`, roots);
  if (selfDraw) add('自摸', 1);
  if (gangFlower) add('杠上花', 1);
  if (rob) add('抢杠胡', 1);
  return { fan, names, items };
}

function isAllTriplets(hand: number[]): boolean {
  const c = toCounts(hand);
  let pairs = 0;
  for (let i = 0; i < 27; i++) {
    if (c[i] === 0) continue;
    if (c[i] === 2) pairs++;
    else if (c[i] === 3) continue;
    else if (c[i] === 4) pairs++;
    else return false;
  }
  return pairs <= 1;
}

const pointsOf = (fan: number) => Math.min(32, Math.pow(2, Math.max(0, fan - 1)));

/* ---------------- 电脑 ---------------- */

function aiSwap(st: MjState, seat: number): number[] {
  const hand = st.hands[seat];
  const bySuit = [0, 1, 2].map((s) => hand.filter((t) => suitOf(t) === s));
  // 挑张数最多的一门，出最零散的三张
  bySuit.sort((a, b) => b.length - a.length);
  const pick = bySuit[0];
  const c = toCounts(pick);
  const score = (t: number) => {
    const i = t;
    let s = 0;
    if (c[i] >= 2) s += 3;
    if (i % 9 > 0 && c[i - 1]) s += 2;
    if (i % 9 < 8 && c[i + 1]) s += 2;
    return s;
  };
  return pick.slice().sort((a, b) => score(a) - score(b)).slice(0, 3);
}

function aiQue(st: MjState, seat: number): number {
  const cnt = [0, 0, 0];
  for (const t of st.hands[seat]) cnt[suitOf(t)]++;
  let best = 0;
  for (let s = 1; s < 3; s++) if (cnt[s] < cnt[best]) best = s;
  return best;
}

function aiTurn(st: MjState, seat: number, canHuNow = false): any {
  const hand = st.hands[seat];
  const missing = st.missing[seat];
  const melds = st.melds[seat];
  if (canHuNow && canHu(hand, melds, missing)) return { a: 'hu' };
  // 暗杠 / 补杠：手上还留着缺门牌时一律不许杠（和引擎的 wallOk 判定保持一致，
  // 否则 AI 会算出个杠、引擎又不认，白绕一圈）
  const c = toCounts(hand);
  if (!hand.some((x) => suitOf(x) === missing)) {
    for (let t = 0; t < 27; t++) {
      if (suitOf(t) === missing) continue;
      if (c[t] === 4) return { a: 'gang', t };
      const m = melds.find((x) => x.t === 'peng' && x.tile === t);
      if (m && c[t] >= 1) return { a: 'bugang', t };
    }
  }
  // 打牌：先打缺门，再打孤张
  const pool = hand.slice();
  const queTiles = pool.filter((t) => suitOf(t) === missing);
  if (queTiles.length) return { a: 'discard', t: queTiles[0] };
  const cnt = toCounts(pool);
  const val = (t: number) => {
    let s = 0;
    if (cnt[t] >= 2) s += 4;
    if (cnt[t] >= 3) s += 4;
    if (t % 9 > 0 && cnt[t - 1]) s += 2;
    if (t % 9 < 8 && cnt[t + 1]) s += 2;
    if (t % 9 > 1 && cnt[t - 2]) s += 1;
    if (t % 9 < 7 && cnt[t + 2]) s += 1;
    return s + (t % 9 >= 3 && t % 9 <= 5 ? 1 : 0);
  };
  pool.sort((a, b) => val(a) - val(b) || a - b);
  return { a: 'discard', t: pool[0] };
}

function aiClaim(st: MjState, seat: number, tile: number): any {
  const hand = st.hands[seat];
  const missing = st.missing[seat];
  if (canHu(hand, st.melds[seat], missing, tile)) return { a: 'hu' };
  if (suitOf(tile) === missing) return { a: 'pass' };
  // 牌墙已经摸空的时候别碰：碰完既摸不到牌、也没机会打一张，
  // 手牌会停在 3n+2 的「散牌」形态上，收局查大叫直接判没听牌挨罚。
  if (st.wall.length === 0) return { a: 'pass' };
  const same = hand.filter((t) => t === tile).length;
  if (same >= 3) return { a: 'gang' };
  if (same >= 2) return { a: 'peng' };
  return { a: 'pass' };
}

/* ---------------- 一局 ---------------- */

export function create(cfg: GameCfg): { state: MjState; flow: Flow } {
  const r: Rng = rng(cfg.seed);
  const st: MjState = {
    wall: [],
    hands: [[], [], [], []],
    melds: [[], [], [], []],
    discards: [[], [], [], []],
    acts: [null, null, null, null],
    missing: [-1, -1, -1, -1],
    dealer: 0,
    turn: 0,
    phase: 'swap',
    dir: 0,
    lastDiscard: null,
    drawn: -1,
    wins: [],
    ledger: [],
    reason: '',
    scores: [0, 0, 0, 0],
    log: [],
    gangFlag: false,
  };

  function log(s: string) {
    st.log.push(s);
    if (st.log.length > 60) st.log.shift();
  }

  function* run(): Flow {
    // 洗牌发牌
    const deck: number[] = [];
    for (let t = 0; t < 27; t++) for (let k = 0; k < 4; k++) deck.push(t);
    const shuffled = shuffle(r, deck);
    st.hands = [[], [], [], []];
    st.dealer = Math.floor(r() * 4);
    let at = 0;
    for (let s = 0; s < 4; s++, at += 13) {
      st.hands[s] = shuffled.slice(at, at + 13).sort((a, b) => a - b);
    }
    st.hands[st.dealer].push(shuffled[at++]);
    st.hands[st.dealer].sort((a, b) => a - b); // 庄家 14 张
    st.wall = shuffled.slice(at).reverse();
    st.dir = (Math.floor(r() * 3) as 0 | 1 | 2);
    st.phase = 'swap';
    st.drawn = -1;
    st.turn = st.dealer;
    yield say({ ev: 'deal', dealer: st.dealer, dir: st.dir });

    // 换三张
    const swapPick: number[][] = [[], [], [], []];
    for (let s = 0; s < 4; s++) {
      const ans: any = yield ask({ t: 'swap', seat: s });
      st.acts[s] = '已换三张';
      // 逐张核对：同一张牌只能换出手里真有的那几张
      const pool = st.hands[s].slice();
      const pick: number[] = [];
      for (const t of Array.isArray(ans) ? ans : []) {
        const i = pool.indexOf(t);
        if (i >= 0) {
          pool.splice(i, 1);
          pick.push(t);
        }
        if (pick.length === 3) break;
      }
      const good = pick.length === 3 && new Set(pick.map(suitOf)).size === 1;
      swapPick[s] = good ? pick : aiSwap(st, s);
    }
    // 四个人都选完才一起换：以前选一家就抽走三张，别人看自己的手牌会少三张
    for (let s = 0; s < 4; s++)
      for (const t of swapPick[s]) {
        // 逐张删，indexOf 找不到就跳过（不能 splice(-1,1)，那会删错最后一张）
        const i = st.hands[s].indexOf(t);
        if (i >= 0) st.hands[s].splice(i, 1);
      }
    const taken: number[][] = [[], [], [], []];
    for (let s = 0; s < 4; s++) {
      const to = (s + (st.dir === 0 ? 1 : st.dir === 1 ? 2 : 3)) % 4;
      taken[to] = swapPick[s];
    }
    for (let s = 0; s < 4; s++) {
      st.hands[s] = [...st.hands[s], ...taken[s]].sort((a, b) => a - b);
    }
    yield say({ ev: 'swapped' });

    // 定缺
    st.phase = 'que';
    for (let s = 0; s < 4; s++) {
      const ans: any = yield ask({ t: 'que', seat: s });
      let q = typeof ans === 'number' ? ans : -1;
      st.acts[s] = '定缺';
      if (q < 0 || q > 2) q = aiQue(st, s);
      st.missing[s] = q;
      st.acts[s] = '已定缺';
    }
    st.phase = 'play';
    yield say({ ev: 'queued', missing: st.missing.slice() });

    // 天胡：庄家起手 14 张就成牌，按自摸算（原来只有摸到牌才算，起手成牌点不了胡）
    if (canHu(st.hands[st.dealer], st.melds[st.dealer], st.missing[st.dealer])) {
      const a: any = yield ask({ t: 'turn', seat: st.dealer, d: { drawn: -1, canHu: true, first: true } });
      if (a && a.a === 'hu') win(st.dealer, -1, false);
    }

    // 摸打（庄家起手 14 张，先打一张，不摸牌）
    // 血流成河：胡牌不退场，接着摸打，可以多次胡，一直打到牌墙摸完
    let cur = st.dealer;
    let claimed = true;
    while (st.wall.length > 0) {
      // 血流成河的规矩是牌墙摸完才收局：四家都胡过之后照样能接着摸、接着胡，
      // 早收会把后面还能发生的自摸、杠上花全砍掉
      if (!claimed) {
        const t = st.wall.pop()!;
        st.lastDiscard = null;
        st.hands[cur].push(t);
        st.hands[cur].sort((a, b) => a - b);
        st.drawn = t;
      } else {
        st.drawn = -1;
      }
      const hand = st.hands[cur];
      const melds = st.melds[cur];
      st.turn = cur;
      const canHuNow = st.drawn >= 0 && canHu(hand, melds, st.missing[cur]);
      yield say({ ev: 'turn', seat: cur, drawn: st.drawn });

      const ans: any = yield ask({ t: 'turn', seat: cur, d: { drawn: st.drawn, canHu: canHuNow } });
      const act = ans && ans.a;

      if (act === 'hu' && canHuNow) {
        win(cur, -1, st.gangFlag);
        st.gangFlag = false;
        // 自摸胡完，手里还是 14 张，接着打一张；下家再摸
        claimed = true;
        st.drawn = -1;
        continue;
      }
      // 杠要从牌墙补一张；牌墙空了就不能杠，否则手牌会凭空少一张
      // 胡过的牌手也不能再杠（血流成河：胡了只能摸、打、再胡）
      // 定缺的牌没打完之前不能杠（碰/直杠那边同理）：四川规矩是缺门优先，杠走一张
      // 就等于把这轮该打的缺门牌留在了手里，节奏会被拖乱
      const queHold = hand.some((x) => suitOf(x) === st.missing[cur]);
      const wallOk = st.wall.length > 0 && !(st.wins || []).some((w) => w.seat === cur) && !queHold;
      if ((act === 'gang' || act === 'bugang') && typeof ans.t === 'number' && wallOk) {
        const t = ans.t;
        const cnt = hand.filter((x) => x === t).length;
        if (act === 'gang' && cnt === 4 && suitOf(t) !== st.missing[cur]) {
          st.hands[cur] = hand.filter((x) => x !== t);
          st.melds[cur].push({ t: 'angang', tile: t, from: cur });
          log(`${cur}号 暗杠 ${tileName(t)}`);
          payGang(cur, 2, '暗杠');
          yield say({ ev: 'gang', seat: cur, tile: t, kind: 'angang' });
          claimed = false;
          st.gangFlag = true;
          continue;
        }
        const m = st.melds[cur].find((x) => x.t === 'peng' && x.tile === t);
        if (act === 'bugang' && m && cnt >= 1 && takeN(st.hands[cur], t, 1)) {
          m.t = 'gang';
          log(`${cur}号 补杠 ${tileName(t)}`);
          yield say({ ev: 'gang', seat: cur, tile: t, kind: 'bugang' });
          // 抢杠胡：这一张被胡走，这一杠就不算成立
          let robbed = false;
          for (let s = 0; s < 4; s++) {
            if (s === cur) continue;
            if (canHu(st.hands[s], st.melds[s], st.missing[s], t)) {
              const a: any = yield ask({ t: 'claim', seat: s, d: { tile: t, from: cur, rob: true, canHu: true, canPeng: false, canGang: false } });
              st.acts[s] = a && a.a === 'hu' ? '抢杠胡' : '过';
              if (a && a.a === 'hu') {
                win(s, cur, false, true, t);
                robbed = true;
              }
            }
          }
          if (robbed) {
            // 抢杠胡：这一杠不成立，所以不下「补杠」的杠分（杠分先付后退太绕，干脆等抢完再结）。
            // 这 4 张仍然算是杠摆着（被胡的那张就是杠上的第 4 张），全桌牌数还是 108。
            log(`${cur}号 的杠被抢了，补杠不成立、不下杠分`);
          } else payGang(cur, 1, '补杠');
          // 补杠的人在血流成河里继续摸一张
          claimed = false;
          // 杠被抢了就不是「杠上摸的牌」，别再按杠上花加番
          st.gangFlag = !robbed;
          continue;
        }
      }
      // 出牌
      let tile = typeof ans?.t === 'number' ? ans.t : -1;
      // 定缺：手上还有缺门的牌就必须先打缺门（不能只靠界面拦）
      const queLeft = st.hands[cur].filter((x) => suitOf(x) === st.missing[cur]);
      if (queLeft.length && !queLeft.includes(tile)) tile = queLeft[0];
      if (!st.hands[cur].includes(tile)) {
        let guard = 0;
        while (!st.hands[cur].includes(tile) && guard++ < 5) {
          const a2 = aiTurn(st, cur);
          tile = typeof a2?.t === 'number' ? a2.t : -1;
          if (a2?.a === 'discard' && st.hands[cur].includes(tile)) break;
        }
      }
      if (!st.hands[cur].includes(tile)) tile = st.hands[cur][0];
      const di = st.hands[cur].indexOf(tile);
      if (di < 0) {
        // 手里一张都没有（正常流程不会发生），收局而不是删错牌
        st.phase = 'over';
        yield say({ ev: 'over', winner: -1, reason: '牌摸完了，结算' });
        return;
      }
      st.hands[cur].splice(di, 1);
      st.discards[cur].push(tile);
      st.lastDiscard = { seat: cur, tile };
      st.acts[cur] = null;
      st.gangFlag = false;
      log(`${cur}号 打出 ${tileName(tile)}`);
      yield say({ ev: 'discard', seat: cur, tile });

      // 别家要不要
      const cands: { seat: number; canHu: boolean; canPeng: boolean; canGang: boolean }[] = [];
      for (let k = 1; k <= 3; k++) {
        const s = (cur + k) % 4;
        const h = st.hands[s];
        const hu = canHu(h, st.melds[s], st.missing[s], tile);
        // 血流成河：胡过的牌手还能继续摸打、还能再胡，但不能再碰、不能再杠
        const done = (st.wins || []).some((w) => w.seat === s);
        const same = h.filter((x) => x === tile).length;
        // 缺门牌没打完之前不能碰、不能杠（胡由 canHu 自己拦着）
        const que = h.some((x) => suitOf(x) === st.missing[s]);
        const peng = !done && !que && same >= 2 && suitOf(tile) !== st.missing[s];
        const gang = !done && !que && same >= 3 && suitOf(tile) !== st.missing[s] && st.wall.length > 0;
        if (hu || peng) cands.push({ seat: s, canHu: hu, canPeng: peng, canGang: gang });
      }
      let done = false;
      if (cands.length) {
        const answers: { seat: number; a: string }[] = [];
        for (const c of cands) {
          const a: any = yield ask({ t: 'claim', seat: c.seat, d: { tile, from: cur, canHu: c.canHu, canPeng: c.canPeng, canGang: c.canGang } });
          const av = a && a.a ? a.a : 'pass';
          st.acts[c.seat] = av === 'peng' ? '碰' : av === 'gang' ? '杠' : av === 'hu' ? '胡' : '过';
          answers.push({ seat: c.seat, a: av });
        }
        // 只认上面真算出来的候选：乱点「碰/杠」会让 splice(indexOf(-1)) 删掉手里最后一张牌
        const hus = answers.filter((x) => x.a === 'hu' && cands.find((c) => c.seat === x.seat)!.canHu);
        if (hus.length) {
          // 一炮多响，血流成河里每家都算分，胡了的人继续在局里
          for (const h of hus) win(h.seat, cur, false, false, tile);
          cur = nextActive(st, cur);
          claimed = false;
          continue;
        }
        const gang = st.wall.length > 0 ? answers.find((x) => x.a === 'gang' && cands.find((c) => c.seat === x.seat)!.canGang) : undefined;
        if (gang && takeN(st.hands[gang.seat], tile, 3)) {
          const s = gang.seat;
          // 这张被杠走了，牌河里就不该还留着
          st.discards[cur].pop();
          st.melds[s].push({ t: 'gang', tile, from: cur });
          st.lastDiscard = null;
          log(`${s}号 直杠 ${tileName(tile)}`);
          // 直杠按四川规矩：点杠的那一家付 2 分，不是全桌平摊
          st.scores[cur] -= 2;
          st.scores[s] += 2;
          const gidd = (st.gid = (st.gid || 0) + 1);
          st.ledger.push({ seat: s, d: 2, why: `${cur + 1}号点杠`, gid: gidd });
          st.ledger.push({ seat: cur, d: -2, why: `点杠给${s + 1}号`, gid: gidd });
          yield say({ ev: 'gang', seat: s, tile, kind: 'gang' });
          cur = s;
          claimed = false;
          st.gangFlag = true;
          continue;
        }
        const peng = answers.find((x) => x.a === 'peng' && cands.find((c) => c.seat === x.seat)!.canPeng);
        if (peng && takeN(st.hands[peng.seat], tile, 2)) {
          const s = peng.seat;
          // 被碰走的那张要从牌河拿走，不然同一张牌在牌河和副露里各算一次
          st.discards[cur].pop();
          st.melds[s].push({ t: 'peng', tile, from: cur });
          st.lastDiscard = null;
          log(`${s}号 碰 ${tileName(tile)}`);
          yield say({ ev: 'peng', seat: s, tile });
          cur = s;
          claimed = true;
          continue;
        }
      }
      cur = nextActive(st, cur);
      claimed = false;
    }
    // 牌墙摸完才收局（血流成河四家全胡也不提前收，后面还能自摸、杠上花），
    // 先按四川规矩查花猪、查大叫，再收局；胡过的人按每次胡牌分别算过分
    const beforePenalty = st.ledger.length;
    endPenalties(st, log);
    const punished = st.ledger.length > beforePenalty;
    st.phase = 'over';
    /* 一个人都没胡时别再笼统写「流局」：查花猪/查大叫真扣了分，玩家看到「流局」
       却发现自己 -16，会以为结算算错。有没有赔分分两种说法写清楚。 */
    st.reason = st.wins.length
      ? '牌摸完了，结算'
      : punished
        ? '牌摸完了，无人胡牌 · 按花猪、查大叫赔分'
        : '牌摸完了，流局（无人胡牌、也没有赔分）';
    yield say({ ev: 'over', winner: -1, reason: st.reason });
    return;
  }

  function payGang(seat: number, each: number, why: string) {
    const gid = (st.gid = (st.gid || 0) + 1);
    st.ledger.push({ seat, d: each * 3, why, gid });
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      st.scores[s] -= each;
      st.scores[seat] += each;
      st.ledger.push({ seat: s, d: -each, why: `${why}（付给${seat + 1}号）`, gid });
    }
  }

  function win(seat: number, from: number, gangFlower: boolean, rob = false, extra?: number) {
    const hand = st.hands[seat];
    const melds = st.melds[seat];
    const { fan, names, items } = fanOf(hand, melds, from < 0, gangFlower, rob, extra);
    const points = pointsOf(fan);
    const tiles = extra === undefined ? hand.slice() : [...hand, extra].sort((a, b) => a - b);
    const info: WinInfo = { seat, from, fan, points, names, tiles, items };
    st.wins.push(info);
    if (from < 0) {
      st.ledger.push({ seat, d: points * 3, why: `自摸 ${names.join('·')}` });
      for (let s = 0; s < 4; s++) {
        if (s === seat) continue;
        st.scores[s] -= points;
        st.scores[seat] += points;
        st.ledger.push({ seat: s, d: -points, why: `${seat + 1}号自摸` });
      }
    } else {
      st.scores[from] -= points;
      st.scores[seat] += points;
      st.ledger.push({ seat, d: points, why: `${from + 1}号点炮 ${names.join('·')}` });
      st.ledger.push({ seat: from, d: -points, why: `点炮给${seat + 1}号` });
    }
    log(`${seat}号 胡牌${from < 0 ? '（自摸）' : `（${from}号点炮）`} ${names.join('·')} ${points}分`);
  }

  return { state: st, flow: run() };
}

/** 收局前的查花猪 / 查大叫（血流成河的标准收尾）：
 *  花猪＝手里还捏着缺门的牌，按封顶 16 分赔给其他三家；
 *  大叫＝缺门打完了却没听牌，赔给每个听牌家他们能胡的最大那份（按点炮算，不含自摸番）。
 *  两家都听的按各自最大番分别赔，谁都不漏。 */
/** 结算卡「收赔账」只列杠分、花猪、查大叫这三类；胡牌进账（自摸/点炮）由每条胡牌行
 *  单独展示。番名里「杠上花」「抢杠胡」也带「杠」字，这里必须先把胡牌进账排掉，
 *  否则 24 分的杠上花自摸会被写成「收杠 +24」，真杠分（2 分/家）混在一起，玩家加不上账。 */
export function ledgerKind(why: string): '' | '杠' | '花猪' | '查大叫' {
  if (/自摸|点炮/.test(why)) return '';
  if (/杠/.test(why)) return '杠';
  if (/花猪/.test(why)) return '花猪';
  if (/查大叫|未听牌/.test(why)) return '查大叫';
  return '';
}

export function endPenalties(st: MjState, log: (s: string) => void = () => {}) {
  const seats = [0, 1, 2, 3];
  // 胡过的牌手不参与查花猪、查大叫：他已经落袋，后面摸牌打牌都是白送的，
  // 再按手牌判他「没听牌」去赔分，等于胡了还要挨罚。
  const done = seats.map((s) => (st.wins || []).some((w) => w.seat === s));
  const queLeft = seats.map((s) => (done[s] ? 0 : st.hands[s].filter((t) => suitOf(t) === st.missing[s]).length));
  // 听口按各自的牌姿分开算：3n+1 是标准等牌姿势；3n+2 说明这家刚碰完还没轮到打牌，
  // 得按「打掉一张之后能听什么」判，否则牌墙刚好摸完的那一手会被冤枉成「没听牌」
  const ting: { t: number; hand: number[] }[][] = seats.map((s) => {
    if (done[s] || queLeft[s]) return [];
    const h = st.hands[s];
    if (h.length % 3 === 1) return tingOf(h, st.melds[s], st.missing[s]).map((t) => ({ t, hand: h }));
    return tingAfterDiscard(h, st.melds[s], st.missing[s]);
  });
  const move = (from: number, to: number, pts: number, why: string) => {
    const gid = (st.gid = (st.gid || 0) + 1);
    st.scores[from] -= pts;
    st.scores[to] += pts;
    st.ledger.push({ seat: from, d: -pts, why, gid });
    st.ledger.push({ seat: to, d: pts, why: `${from + 1}号${why}`, gid });
  };
  for (const s of seats) {
    if (done[s] || !queLeft[s]) continue;
    for (const o of seats) if (o !== s) move(s, o, 16, '花猪');
    log(`${s + 1} 号花猪（还留着 ${queLeft[s]} 张缺门牌），赔三家各 16 分`);
  }
  for (const s of seats) {
    if (done[s] || queLeft[s] || ting[s].length) continue;
    for (const o of seats) {
      if (o === s || !ting[o].length) continue;
      // 算番要用「他真正等牌时的手牌」：3n+2 的家已经先打掉一张了
      const pts = Math.max(
        ...ting[o].map((e) => pointsOf(fanOf(e.hand, st.melds[o], false, false, false, e.t).fan)),
      );
      move(s, o, pts, '查大叫');
      log(`${s + 1} 号没听牌，赔 ${o + 1} 号 ${pts} 分`);
    }
  }
}

/* 血流成河里没有人退场：胡了也接着摸打，所以“下一家”就是右手边那一家。
   以前这里还挂着一个 out[] 标记（想过“胡了就跳过”），但那个数组从头到尾没被置真过，
   留着只是让读代码的人以为存在退场逻辑。 */
const nextActive = (_st: MjState, cur: number): number => (cur + 1) % 4;

/** 听牌：手上是 3n+1 张时，逐张试摸能胡的就是听口 */
/* 碰完的那一手是 3n+2 张：玩家还要打掉一张才算听牌姿势。
   直接从手牌判听会一律判成「没听」，牌墙在这时候摸完就会冤枉罚他分。
   这里逐张试打，看打完之后能听哪些牌。 */
export function tingAfterDiscard(hand: number[], melds: Meld[], missing: number): { t: number; hand: number[] }[] {
  if (missing < 0 || hand.length % 3 !== 2) return [];
  const out: { t: number; hand: number[] }[] = [];
  const tried = new Set<number>();
  for (const d of hand) {
    if (tried.has(d)) continue; // 同一张牌打掉效果一样，只试一次
    tried.add(d);
    const rest = hand.slice();
    rest.splice(rest.indexOf(d), 1);
    for (const t of tingOf(rest, melds, missing)) out.push({ t, hand: rest });
  }
  return out;
}

export function tingOf(hand: number[], melds: Meld[], missing: number): number[] {
  if (missing < 0 || hand.length % 3 !== 1) return [];
  const c = new Array(27).fill(0) as number[];
  for (const t of hand) c[t]++;
  const out: number[] = [];
  for (let t = 0; t < 27; t++) {
    if (suitOf(t) === missing) continue;
    if (c[t] >= 4) continue;
    if (canHu(hand, melds, missing, t)) out.push(t);
  }
  return out;
}

export function view(st: MjState, seat: number) {
  return {
    game: 'mahjong',
    hand: st.hands[seat] || [],
    counts: st.hands.map((h) => h.length),
    melds: st.melds.map((ms, i) =>
      // 别人的暗杠不给牌面（自己看得见自己的）
      i === seat ? ms : ms.map((m) => (m.t === 'angang' ? { ...m, tile: -1 } : m)),
    ),
    discards: st.discards,
    acts: st.acts,
    missing: st.missing,
    turn: st.turn,
    dealer: st.dealer,
    phase: st.phase,
    dir: st.dir,
    drawn: st.turn === seat ? st.drawn : -1,
    // 只在自己没摸牌（13/10/7 张这种等牌姿势）时算听口，摸了牌得先打出去才算
    ting: st.phase === 'play' && (st.turn !== seat || st.drawn < 0) ? tingOf(st.hands[seat] || [], st.melds[seat] || [], st.missing[seat]) : [],
    lastDiscard: st.lastDiscard,
    wall: st.wall.length,
    reason: st.reason || '',
    huN: [0, 1, 2, 3].map((s) => st.wins.filter((w) => w.seat === s).length),
    wins: st.wins,
    ledger: st.ledger,
    scores: st.scores,
    log: st.log,
    seat,
  };
}

export const mahjong: GameDef = {
  id: 'majiang',
  name: '血流成河·换三张',
  min: 4,
  max: 4,
  desc: '四川麻将：换三张、定缺、血流成河',
  create,
  view,
  ai: (st: MjState, a: Ask) => {
    if (a.t === 'swap') return aiSwap(st, a.seat);
    if (a.t === 'que') return aiQue(st, a.seat);
    if (a.t === 'turn') return aiTurn(st, a.seat, !!a.d?.canHu);
    if (a.t === 'claim') return aiClaim(st, a.seat, a.d?.tile);
    return null;
  },
  auto: (st: MjState, a: Ask) => {
    if (a.t === 'swap') return aiSwap(st, a.seat);
    if (a.t === 'que') return aiQue(st, a.seat);
    if (a.t === 'turn') {
      // 托管也要胡：能自摸的牌被超时直接打掉，等于白送一手胡牌
      if (a.d?.canHu) return { a: 'hu' };
      const t = st.hands[a.seat];
      const que = st.missing[a.seat];
      const q = t.find((x) => suitOf(x) === que);
      return { a: 'discard', t: q ?? t[0] };
    }
    // 别人打出的牌能胡就胡：托管什么都不做是最亏的一步，白丢一手牌
    if (a.t === 'claim') return a.d?.canHu ? { a: 'hu' } : { a: 'pass' };
    return { a: 'pass' };
  },
};
