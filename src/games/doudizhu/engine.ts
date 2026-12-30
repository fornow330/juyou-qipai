import { rng, shuffle, type Rng } from '../../core/rng';
import type { Ask } from '../../core/flow';
import type { GameCfg, GameDef } from '../../core/session';
import { ask, say, type Flow } from '../../core/flow';

/* ============ 牌 ============ */
// 3..10 = 3..10，J=11 Q=12 K=13 A=14 2=15 小王=16 大王=17
export function makeDeck(decks: number) {
  const rank: number[] = [];
  const suit: number[] = [];
  let id = 0;
  for (let d = 0; d < decks; d++) {
    for (let r = 3; r <= 15; r++)
      for (let s = 0; s < 4; s++) {
        rank[id] = r;
        suit[id] = s;
        id++;
      }
    rank[id] = 16;
    suit[id] = 4;
    id++;
    rank[id] = 17;
    suit[id] = 4;
    id++;
  }
  return { rank, suit };
}

export const RANK_TXT = ['', '', '', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', '小王', '大王'];
export const SUIT_TXT = ['♠', '♥', '♣', '♦', ''];

/* ============ 牌型 ============ */
export type PatKind =
  | 'single'
  | 'pair'
  | 'trio'
  | 'trio1'
  | 'trio2'
  | 'straight'
  | 'pairseq'
  | 'plane'
  | 'plane1'
  | 'plane2'
  | 'four1'
  | 'four2'
  | 'bomb'
  | 'rocket';

export interface Pat {
  k: PatKind;
  main: number;
  /** 连的张数（顺子/连对/飞机的组数），单张组为 1 */
  len: number;
  /** 总张数 */
  n: number;
}

const KIND_TXT: Record<PatKind, string> = {
  single: '单张',
  pair: '对子',
  trio: '三张',
  trio1: '三带一',
  trio2: '三带二',
  straight: '顺子',
  pairseq: '连对',
  plane: '飞机',
  plane1: '飞机带单',
  plane2: '飞机带对',
  four1: '四带二',
  four2: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};
export const kindTxt = (k: PatKind) => KIND_TXT[k];

/** 春天：地主赢且农民一张没出；反春天：农民赢且地主只出过一手。
 *  抽成纯函数是想让它能被单测——对局里真碰上春天概率太低，靠跑局验证碰不到。 */
export const isSpring = (landlordWin: boolean, landlordPlays: number, farmerPlays: number) =>
  landlordWin ? farmerPlays === 0 : landlordPlays <= 1;

function isSeq(ks: number[]): boolean {
  if (ks.length < 2) return true;
  if (ks[ks.length - 1] > 14) return false;
  for (let i = 1; i < ks.length; i++) if (ks[i] !== ks[i - 1] + 1) return false;
  return true;
}

/** 判断一手牌是什么牌型（不合法返回 null） */
export function detect(ranks: number[]): Pat | null {
  const n = ranks.length;
  if (!n) return null;
  const c = new Map<number, number>();
  for (const r of ranks) c.set(r, (c.get(r) || 0) + 1);
  const ks = [...c.keys()].sort((a, b) => a - b);
  const cnt = (r: number) => c.get(r) || 0;

  // 王炸：一小一大（一副牌）或四张王（两副牌）。两张同样的王不算。
  if (n === 2 && cnt(16) === 1 && cnt(17) === 1) return { k: 'rocket', main: 17, len: 1, n };
  if (n === 4 && cnt(16) === 2 && cnt(17) === 2) return { k: 'rocket', main: 17, len: 1, n };

  if (ks.length === 1) {
    const m = cnt(ks[0]);
    if (m === 1) return { k: 'single', main: ks[0], len: 1, n };
    if (m === 2) return { k: 'pair', main: ks[0], len: 1, n };
    if (m === 3) return { k: 'trio', main: ks[0], len: 1, n };
    return { k: 'bomb', main: ks[0], len: 1, n };
  }

  // 三张 / 飞机 及其带牌
  const triples = ks.filter((r) => cnt(r) === 3);
  if (triples.length >= 1) {
    // 取最长连续三张段（从 triples 里找连续）
    for (let i = 0; i < triples.length; i++) {
      let j = i;
      while (j + 1 < triples.length && triples[j + 1] === triples[j] + 1 && triples[j] < 14) j++;
      const run = triples.slice(i, j + 1);
      // 飞机不能用 2 和大小王；单组三张（三带一/三带二）可以用 2
      if (run.length > 1 && run[run.length - 1] > 14) continue;
      const k = run.length;
      const base = 3 * k;
      const rest = n - base;
      const runSet = new Set(run);
      const others = ks.filter((r) => !runSet.has(r));
      const otherCards = others.reduce((s, r) => s + cnt(r), 0);
      if (otherCards !== rest) continue;
      if (k === 1) {
        if (rest === 0) return { k: 'trio', main: run[0], len: 1, n };
        if (rest === 1) return { k: 'trio1', main: run[0], len: 1, n };
        if (rest === 2 && others.length === 1 && cnt(others[0]) === 2) return { k: 'trio2', main: run[0], len: 1, n };
      } else {
        if (rest === 0) return { k: 'plane', main: run[0], len: k, n };
        if (rest === k && others.every((r) => cnt(r) === 1)) return { k: 'plane1', main: run[0], len: k, n };
        if (rest === 2 * k && others.length === k && others.every((r) => cnt(r) === 2))
          return { k: 'plane2', main: run[0], len: k, n };
      }
    }
  }

  // 四带二
  const fours = ks.filter((r) => cnt(r) === 4);
  for (const f of fours) {
    const rest = n - 4;
    const others = ks.filter((r) => r !== f);
    if (rest === 2 && others.length === 2 && others.every((r) => cnt(r) === 1)) return { k: 'four1', main: f, len: 1, n };
    // 两副牌里也认「四带一对」
    if (rest === 2 && others.length === 1 && cnt(others[0]) === 2) return { k: 'four1', main: f, len: 1, n };
    if (rest === 4 && others.length === 2 && others.every((r) => cnt(r) === 2)) return { k: 'four2', main: f, len: 1, n };
  }

  // 顺子 / 连对
  if (ks.every((r) => cnt(r) === 1) && n >= 5 && isSeq(ks)) return { k: 'straight', main: ks[0], len: n, n };
  if (ks.every((r) => cnt(r) === 2) && n >= 6 && ks.length >= 3 && isSeq(ks))
    return { k: 'pairseq', main: ks[0], len: ks.length, n };
  return null;
}

/** b 能不能压过 a（a 为空表示自由出牌） */
export function beats(a: Pat | null, b: Pat): boolean {
  if (b.k === 'rocket') return true;
  if (!a) return true;
  if (a.k === 'rocket') return false;
  if (b.k === 'bomb' && a.k !== 'bomb') return true;
  if (a.k === 'bomb' && b.k !== 'bomb') return false;
  // 炸弹对炸弹：两副牌里 5~8 张同点也是炸弹，张数多的压张数少的，同张数比点数
  if (a.k === 'bomb' && b.k === 'bomb') return b.n > a.n || (b.n === a.n && b.main > a.main);
  return a.k === b.k && a.len === b.len && a.n === b.n && b.main > a.main;
}

/* ============ 走子生成 ============ */
export interface Move {
  cards: number[];
  pat: Pat;
}

export function genMoves(hand: number[], rank: number[]): Move[] {
  const by = new Map<number, number[]>();
  for (const c of hand) {
    const r = rank[c];
    if (!by.has(r)) by.set(r, []);
    by.get(r)!.push(c);
  }
  const ranks = [...by.keys()].sort((a, b) => a - b);
  const out: Move[] = [];
  const push = (cards: number[]) => {
    const p = detect(cards.map((c) => rank[c]));
    if (p) out.push({ cards, pat: p });
  };
  const ids = (r: number) => by.get(r) || [];

  for (const r of ranks) {
    const a = ids(r);
    push([a[0]]);
    if (a.length >= 2) push(a.slice(0, 2));
    if (a.length >= 3) push(a.slice(0, 3));
    // 两副牌里同点能有 5~8 张，都是炸弹，张数越多越大
    for (let k = 4; k <= a.length; k++) push(a.slice(0, k));
  }
  // 三带
  for (const r of ranks) {
    const a = ids(r);
    if (a.length < 3) continue;
    const rest = ranks.filter((x) => x !== r);
    for (const s of rest) {
      push([...a.slice(0, 3), ids(s)[0]]);
      const b = ids(s);
      if (b.length >= 2) push([...a.slice(0, 3), ...b.slice(0, 2)]);
    }
  }
  // 顺子
  for (let s = 3; s <= 10; s++) {
    for (let len = 5; s + len - 1 <= 14; len++) {
      const seg: number[] = [];
      let ok = true;
      for (let i = 0; i < len; i++) {
        const r = s + i;
        if (!by.has(r)) {
          ok = false;
          break;
        }
        seg.push(ids(r)[0]);
      }
      if (ok) push(seg);
    }
  }
  // 连对
  for (let s = 3; s <= 12; s++) {
    for (let len = 3; s + len - 1 <= 14; len++) {
      const seg: number[] = [];
      let ok = true;
      for (let i = 0; i < len; i++) {
        const r = s + i;
        if (ids(r).length < 2) {
          ok = false;
          break;
        }
        seg.push(...ids(r).slice(0, 2));
      }
      if (ok) push(seg);
    }
  }
  // 飞机
  for (let s = 3; s <= 13; s++) {
    for (let len = 2; s + len - 1 <= 14; len++) {
      const base: number[] = [];
      let ok = true;
      for (let i = 0; i < len; i++) {
        const r = s + i;
        if (ids(r).length < 3) {
          ok = false;
          break;
        }
        base.push(...ids(r).slice(0, 3));
      }
      if (!ok) break;
      push(base);
      const rest = ranks.filter((r) => r < s || r > s + len - 1);
      // 带单
      const singles: number[] = [];
      for (const r of rest) {
        if (singles.length >= len) break;
        singles.push(ids(r)[0]);
      }
      if (singles.length === len) push([...base, ...singles]);
      // 带对
      const pairs: number[] = [];
      for (const r of rest) {
        if (pairs.length >= len * 2) break;
        if (ids(r).length >= 2) pairs.push(...ids(r).slice(0, 2));
      }
      if (pairs.length === len * 2) push([...base, ...pairs]);
    }
  }
  // 四带二
  for (const r of ranks) {
    const a = ids(r);
    if (a.length < 4) continue;
    const rest = ranks.filter((x) => x !== r);
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++) push([...a.slice(0, 4), ids(rest[i])[0], ids(rest[j])[0]]);
    for (let i = 0; i < rest.length; i++)
      for (let j = i + 1; j < rest.length; j++)
        if (ids(rest[i]).length >= 2 && ids(rest[j]).length >= 2)
          push([...a.slice(0, 4), ...ids(rest[i]).slice(0, 2), ...ids(rest[j]).slice(0, 2)]);
    for (const r of rest) if (ids(r).length >= 2) push([...a.slice(0, 4), ...ids(r).slice(0, 2)]);
  }
  // 王炸：一小一大；两副牌还有四张王
  if (by.has(16) && by.has(17)) {
    push([ids(16)[0], ids(17)[0]]);
    if (ids(16).length >= 2 && ids(17).length >= 2) push([...ids(16).slice(0, 2), ...ids(17).slice(0, 2)]);
  }
  // 去重（同一手牌只留一个）
  const seen = new Set<string>();
  return out.filter((m) => {
    const k = m.cards.slice().sort((a, b) => a - b).join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* 出牌提示的排序：按「先正常牌、再拆炸弹的牌、再炸弹、最后王炸」分档，
 *  同一档里从小到大。以前只按点数排，需要跟单张时炸弹（点数可能是 3）会排在最前面，
 *  点一下提示就把炸弹甩出去了；两副牌里还会提示把四张同点拆成一张单牌走。 */
export function hintMoves(hand: number[], rank: number[], need: Pat | null): Move[] {
  let ms = genMoves(hand, rank);
  if (need) ms = ms.filter((m) => beats(need, m.pat));
  if (!ms.length) return ms;
  const tot = new Map<number, number>();
  for (const c of hand) {
    const r = rank[c];
    tot.set(r, (tot.get(r) || 0) + 1);
  }
  const tier = (m: Move) => {
    if (m.pat.k === 'rocket') return 3;
    if (m.pat.k === 'bomb') return 2;
    const used = new Map<number, number>();
    for (const c of m.cards) {
      const r = rank[c];
      used.set(r, (used.get(r) || 0) + 1);
    }
    for (const [r, k] of used) if ((tot.get(r) || 0) >= 4 && k < 4) return 1;
    return 0;
  };
  // 能一把走完就先给这一手，别让玩家自己找
  const fin = ms.filter((m) => m.cards.length === hand.length);
  const pool = fin.length ? fin : ms;
  return pool
    .map((m) => ({ m, t: tier(m) }))
    .sort((a, b) => a.t - b.t || a.m.pat.main - b.m.pat.main || a.m.pat.n - b.m.pat.n)
    .map((x) => x.m);
}

/* ============ 一局 ============ */
export interface DzState {
  decks: number;
  seats: number;
  rank: number[];
  suit: number[];
  hand: number[][];
  bottom: number[];
  landlord: number;
  turn: number;
  last: { seat: number; cards: number[]; pat: Pat } | null;
  passes: number;
  mult: number;
  bombs: number;
  bid: number;
  /** 每人是否加倍：地主加倍全局翻倍，农民加倍只影响他自己那份 */
  dbl: number[];
  /** 每人是否明牌：明牌的人手牌对所有人亮出，只翻他自己那一份（×2），别人不受影响 */
  ming: number[];
  /** 每人是否抢地主：抢一次整局倍数翻一倍，抢到的人当新地主 */
  rob: number[];
  phase: 'show' | 'bid' | 'rob' | 'dbl' | 'play' | 'over';
  winner: number;
  result: { seat: number; score: number }[] | null;
  played: number; // 地主出牌次数（判春天）
  farmerPlayed: number;
  finalMult: number; // 结算倍数（含底分、炸弹、春天）
  spring: boolean; // 本局是否春天/反春天
  /** 每个座位最近一次动作的气泡文字（「3分」「不叫」「不出」「要不起」），出过牌就清空 */
  acts: (string | null)[];
  /** 本轮（这一墩）每家出的牌，界面按座位摆开；一轮全过后清空 */
  trick: { seat: number; cards: number[] }[];
  log: string[];
  /** 记牌器：每个点数已经打出过几张（含我自己出的），界面拿它算“外面还剩几张” */
  used: number[];
  /** 上一墩最后那一手：新一轮开始时桌面已收走，但玩家常常忘了刚才是什么牌型 */
  prev: { seat: number; cards: number[] } | null;
}

/** 手牌够不够硬：王、2、A 和炸弹都算分。
 *  引擎叫分和界面「建议叫 X 分」共用这一份，别再各写一套口径。 */
export function handPower(hand: number[], rank: number[]): number {
  const hs = hand.map((c) => rank[c]);
  let p = 0;
  for (const r of hs) {
    if (r === 17) p += 4;
    else if (r === 16) p += 3;
    else if (r === 15) p += 2;
    else if (r === 14) p += 1;
  }
  const c = new Map<number, number>();
  for (const r of hs) c.set(r, (c.get(r) || 0) + 1);
  // 两副牌里 5~8 张同点也是炸弹，判「牌硬」时不能只认正好 4 张
  for (const v of c.values()) if (v >= 4) p += 3;
  return p;
}

/** 这副牌值几分：两副牌（四人斗地主）25 张的牌力中位数就是 12 分，
 *  照搬一副牌 5/8/11 的线会家家喊 3 分。按分位数对齐取 10/14/18。 */
export function bidLevel(p: number, cards: number): number {
  const big = cards > 20;
  const t3 = big ? 18 : 11;
  const t2 = big ? 14 : 8;
  const t1 = big ? 10 : 5;
  return p >= t3 ? 3 : p >= t2 ? 2 : p >= t1 ? 1 : 0;
}

/** 加不加倍：牌硬就加倍，地主还要看自己抢了几分。
 *  阈值必须按「每张平均牌力」算：四人斗地主农民 25 张、地主 33 张，
 *  用绝对值比，两副牌天然就过线，实测三家电脑 90% 都点加倍，倍数直接虚高。 */
function aiDbl(st: DzState, seat: number): number {
  const n = st.hand[seat].length || 1;
  const per = handPower(st.hand[seat], st.rank) / n;
  // 一副牌 17 张时 7/17 就是原来那个 7 分线；两副牌 25 张牌更硬，阈值单独一档
  const th = st.hand.length >= 4 ? 0.5 : 7 / 17;
  if (seat === st.landlord) return per >= th + 0.03 || st.bid >= 3 ? 1 : 0;
  return per >= th ? 1 : 0;
}

/** 明牌：手牌亮给全桌看、自己那份翻倍，等于用信息换倍数。
 *  只有能喊到 3 分的牌（王/2/A 扎堆）才值得亮，普通牌亮出去只是让两家看清你底细。 */
function aiShow(st: DzState, seat: number): number {
  const lv = bidLevel(handPower(st.hand[seat], st.rank), st.hand[seat].length);
  return lv >= 3 ? 1 : 0;
}

/** 抢地主：门槛按「自己敢叫 2 分」算。
 *  实测 300 局：用 3 分门槛时三人局 0% 有人抢、四人局 1%（17 张要 11 分牌力，几乎不可能），
 *  等于这一环节白做了；改成 1 分门槛又变成 85% / 97% 天天抢、平均倍数飙到 7.4 / 9.1。
 *  2 分门槛落在 14% / 39%，平均倍数 3.08 / 5.22，跟真人对局的体感最接近。 */
function aiRob(st: DzState, seat: number): number {
  const lv = bidLevel(handPower(st.hand[seat], st.rank), st.hand[seat].length);
  return lv >= 2 ? 1 : 0;
}

function aiBid(st: DzState, seat: number): number {
  const want = bidLevel(handPower(st.hand[seat], st.rank), st.hand[seat].length);
  // 别人已经明牌 = 他那手牌硬到敢亮出来，底分抢不过他还替他抬倍数，
  // 所以只在自己也硬（2 分以上牌力）时才叫。以前电脑完全不理这一轮明牌，
  // 明牌只被「针对打法」惩罚，叫分环节一点代价都没有。
  const oneShown = (st.ming || []).some((x, s) => x && s !== seat);
  const cap = oneShown ? 2 : 3;
  const w = Math.min(want, cap);
  return w > st.bid ? w : 0;
}

function aiPlay(st: DzState, seat: number): number[] {
  const hand = st.hand[seat];
  const last = st.last && st.last.seat !== seat ? st.last : null;
  const moves = genMoves(hand, st.rank);
  // 明牌：对手把整手牌摊在桌上，这里就把他们「能压什么」全算出来（每人只算一次）。
  // 以前明牌只翻明牌者自己那一份，AI 完全当没看见，等于明牌白拿一倍。
  const shownIdx: number[] = [];
  for (let s = 0; s < st.seats; s++) if (s !== seat && (st.ming || [])[s]) shownIdx.push(s);
  const shownMoves = shownIdx.map((s) => genMoves(st.hand[s], st.rank));
  // 只有明牌的人进残局（手里还剩十来张）才逐张推算：整手 17 张摆着也看不清能接什么，
  // 真这么算，AI 等于替玩家把整局读透——实测明牌惩罚从「约两倍」飙到七倍，没人敢明牌了。
  const readable = shownIdx.length > 0 && shownIdx.every((s) => st.hand[s].length <= 10);
  const cannotBeat = (k: number, pat: Pat) => !shownMoves[k].some((x) => beats(pat, x.pat));
  if (!last) {
    // 自由出牌：能一次走完就走完
    const finish = moves.find((m) => m.cards.length === hand.length);
    if (finish) return finish.cards;
    // 试过在这里也「挑一手明牌对手接不住的最长牌型」先甩，实测明牌惩罚从约 2.6 倍
    // 飙到 5.6 倍（400 局：-0.59 → -1.55 → -5.17 分/局），等于明牌自杀，撤回。
    // 领出阶段只当看不清，跟牌阶段才用已知牌算「他到底接不接得住」。
    const cand = moves
      .filter((m) => m.pat.k !== 'bomb' && m.pat.k !== 'rocket')
      .sort((a, b) => a.pat.main - b.pat.main || b.pat.n - a.pat.n);
    // 手牌少时先走大牌型，手牌多时先走小牌
    // （试过「队友快走完就喂最小单张」，实测地主胜率反升 6 个百分点：小单张
    //   多半被地主接走，自己反倒少了一手能连甩的牌型；能减手数的大牌型更值钱）
    // 农民领出一直走最小单张，等于把牌权当场送给地主。改成先甩 6 张以上的牌型，
    // 把手数减下去（300 局同种子对照：地主胜率 74.7% → 71.7%，每局步数 49 → 47）
    const long = cand.filter((m) => m.pat.n >= 6)[0];
    const pick = long || (hand.length <= 8 ? cand.filter((m) => m.pat.n >= 5)[0] || cand[0] : cand[0]);
    if (pick) return pick.cards;
    // 手上一张普通牌都没有（只剩炸弹/王炸）：自由出牌也必须出，
    // 早先这里直接返回空数组，等于在自己该出牌的时候「不出」，整轮白转
    if (moves.length) return moves.slice().sort((a, b) => a.pat.n - b.pat.n || a.pat.main - b.pat.main)[0].cards;
    return hand.length ? [hand[0]] : [];
  }
  const need = last.pat;
  const ok = moves.filter((m) => beats(need, m.pat));
  const safe = ok.filter((m) => m.pat.k !== 'bomb' && m.pat.k !== 'rocket');
  const oppLeft = st.hand[last.seat].length;
  const finish = ok.find((m) => m.cards.length === hand.length);
  if (finish) return finish.cards;
  // 跟牌最怕「拆了自家牌型」：手里三张 5 被当单张跟出去，对子三张全散，
  // 越打越碎、永远成不了型，牌权一路留在领出方手里（实测地主先手胜率 85%、
  // 先手换成农民只有 40%，先手权就是这么贵）。所以候选先按拆牌损失排，再按点数。
  const cntR = new Map<number, number>();
  for (const c of hand) cntR.set(st.rank[c], (cntR.get(st.rank[c]) || 0) + 1);
  const lossOf = (cards: number[]): number => {
    const used = new Map<number, number>();
    for (const c of cards) used.set(st.rank[c], (used.get(st.rank[c]) || 0) + 1);
    let loss = 0;
    for (const [r, u] of used) {
      const have = cntR.get(r) || 0;
      const left = have - u;
      if (left <= 0) continue;
      if (left === 1 && have > 1) loss += 2; // 对子/三张被拆出一个单张
      else if (have > u) loss += 1;
    }
    return loss;
  };
  // 拆牌损失最重，其次是「别拿 2/王 去顶小牌」（权重给足，不然 2 因为无损反而排第一），
  // 最后才按点数从小到大。三条同点被拆一张的损失，远小于白扔一张 2。
  const weight = (m: { cards: number[]; pat: { main: number } }) =>
    lossOf(m.cards) * 3 + (m.pat.main >= 15 ? 4 : 0);
  const cheap = (a: { cards: number[]; pat: { main: number; n: number } }, b: { cards: number[]; pat: { main: number; n: number } }) =>
    weight(a) - weight(b) || a.pat.main - b.pat.main || a.pat.n - b.pat.n;
  // 队友打出牌，农民不顶，让他走（原条件写反了，剩牌少时反而去压队友）
  const sameSide = st.landlord !== seat && st.landlord !== last.seat;
  if (sameSide) return [];
  // 明牌：上家把整手牌亮出来了，这里当真信息用——他知道我剩什么，我也知道他剩什么
  const knK = last ? shownIdx.indexOf(last.seat) : -1;
  const clinch = (m: Move) => knK >= 0 && readable && cannotBeat(knK, m.pat);
  if (safe.length) {
    /* 试过「地主用小牌领出时农民拿 A/K 硬顶去抢牌权」，300 局同种子对照后否决：
       地主胜率 70.3% → 78.0%（四人局 55.0% → 66.7%），农民大牌被逼出来后
       自己再没有第二手能压的牌，牌权反而更容易断。抢牌权得靠「留得住的大牌」，
       不是靠「早用掉的大牌」。 */
    const best = safe.slice().sort(cheap)[0];
    // 不越级跟牌：对方领出的是 3~10 的小牌，自己手里只有 2/王 压得住时宁可过。
    // 原来这里「有得压就压」，AI 会拿唯一的 2 去跟一张 3，等于白送牌力，
    // 打完两轮手里全剩小牌，牌权就再也没拿回来过。
    // 例外：上家明牌、且算得出他这手接不住——这一手就是稳拿牌权，大牌该甩就甩。
    /* 记牌 A 压小牌这条路试过又撤了：条件是「2 和王全出光」，一局里基本不成立，
       300 局对照地主胜率一点没动（70.3% / 55.0% 原封不动），却把
       「手里只有 2 压一张 3 时宁可过」这条规则弄坏了（2 是 15，走 crown 就直接甩）。
       结论：不越级跟牌保持死规则，AI 少一个特例，规则断言也稳。 */
    if (!clinch(best) && best.pat.main >= 15 && best.pat.main - need.main >= (need.main <= 10 ? 4 : 6))
      return [];
    return best.cards;
  }
  // 明牌还能算得更准：他手里就有「一手走完」的牌型，这时过牌等于认输，
  // 唯一的活路是打一手他接不住的（他压不住就轮到我领出，他那手就废了）。
  const clinched = ok.filter((m) => clinch(m)).sort(cheap);
  if (knK >= 0 && readable && ok.length && shownMoves[knK].some((m) => m.cards.length === st.hand[last.seat].length))
    return clinched.length ? clinched[0].cards : [];
  // 对手（多半是地主）剩牌不多时必须拦：5 张以内他一手三带二就能走完，
  // 这时候不能再留着炸弹看戏。原先写 <=2，农民只能眼看地主 5 张一把跑掉。
  if (oppLeft <= 5 && ok.length) return ok.slice().sort(cheap)[0].cards;
  return [];
}

function autoPlay(st: DzState, seat: number): number[] {
  const hand = st.hand[seat];
  if (!hand.length) return []; // 手里已经没牌：绝不能造出 undefined 的「牌」，那会把整局卡死
  // 托管直接借 AI 的判断：原先跟牌分支一律 return []，托管期间别人领出的一手
  // 明明压得住也不压，等于把牌权白送出去；超时托管更容易被判成「故意不出」。
  const r = aiPlay(st, seat);
  if (r.length) return r;
  const last = st.last && st.last.seat !== seat ? st.last : null;
  if (last) return []; // 压不住就过，合规
  let best = hand[0];
  for (const c of hand) if (st.rank[c] < st.rank[best]) best = c;
  return [best];
}

export function create(cfg: GameCfg): { state: DzState; flow: Flow } {
  const decks: number = cfg.opts?.decks || 1;
  const seats: number = cfg.seats;
  const { rank, suit } = makeDeck(decks);
  const total = rank.length;
  const r: Rng = rng(cfg.seed);

  const st: DzState = {
    decks,
    seats,
    rank,
    suit,
    hand: [],
    bottom: [],
    landlord: -1,
    turn: 0,
    last: null,
    passes: 0,
    mult: 1,
    bombs: 0,
    bid: 0,
    dbl: [],
    ming: [],
    rob: [],
    phase: 'bid',
    winner: -1,
    result: null,
    played: 0,
    farmerPlayed: 0,
    finalMult: 1,
    spring: false,
    acts: [],
    trick: [],
    log: [],
    used: new Array(18).fill(0),
    prev: null,
  };

  function* run(): Flow {
    let redeals = 0;
    for (;;) {
      // 发牌
      const all = shuffle(r, Array.from({ length: total }, (_, i) => i));
      const each = decks === 1 ? 17 : 25;
      st.hand = [];
      for (let s = 0; s < seats; s++) st.hand.push(all.slice(s * each, (s + 1) * each).sort(sortCard(st)));
      st.bottom = all.slice(seats * each).sort(sortCard(st));
      st.last = null;
      st.prev = null;
      st.passes = 0;
      st.bid = 0;
      st.mult = 1;
      st.bombs = 0;
      st.winner = -1;
      st.result = null;
      st.played = 0;
      st.farmerPlayed = 0;
      st.finalMult = 1;
      st.spring = false;
      st.acts = new Array(seats).fill(null) as (string | null)[];
      st.trick = [];
      st.dbl = new Array(seats).fill(0) as number[];
      st.ming = new Array(seats).fill(0) as number[];
      st.rob = new Array(seats).fill(0) as number[];
      st.phase = 'bid';
      st.log = [];
      // 记牌器每次重发都要清零：这里会走「没人叫分 → 重新发牌」的分支，
      // 字段原先只在初始化时清了一次，流局重发后记牌器把上一副牌的
      // 出牌记录也算进「已出」，玩家照着错数算牌
      st.used = new Array(18).fill(0);
      yield say({ ev: 'deal', bottom: st.bottom.length });

      // 明牌：腾讯这套是在叫地主之前单独问一次「要不要明牌」，
      // 以前这里是绑在加倍按钮上的（必须加倍才带明牌），流程对不上。
      // 明牌的人整局手牌对全桌亮出，只翻他自己那一份 ×2。
      st.phase = 'show';
      const first = Math.floor(r() * seats);
      for (let i = 0; i < seats; i++) {
        const s = (first + i) % seats;
        const v: unknown = yield ask({ t: 'show', seat: s, d: {} });
        const on = Number(v) ? 1 : 0;
        st.ming[s] = on;
        st.acts[s] = on ? '明牌' : null;
        if (on) yield say({ ev: 'ming', seat: s });
      }
      st.acts = new Array(seats).fill(null) as (string | null)[];

      // 叫分
      let high = 0;
      let highSeat = -1;
      for (let i = 0; i < seats; i++) {
        const s = (first + i) % seats;
        const v: number = yield ask({ t: 'bid', seat: s, d: { high } });
        st.acts[s] = v > 0 && v <= 3 ? `${v}分` : '不叫';
        if (v > high && v <= 3) {
          high = v;
          highSeat = s;
          st.bid = v;
          yield say({ ev: 'bid', seat: s, val: v });
          if (v === 3) break;
        } else {
          yield say({ ev: 'bid', seat: s, val: 0 });
        }
      }
      if (highSeat < 0 && redeals++ < 5) {
        yield say({ ev: 'redeal' });
        continue;
      }
      if (highSeat < 0) {
        // 兜底：连着没人叫，直接让第一家当地主（1 分底），不至于卡死
        highSeat = first;
        high = 1;
        st.bid = 1;
        yield say({ ev: 'bid', seat: first, val: 1 });
      }
      // 抢地主：腾讯棋牌这套是先叫分、把叫得最高的人当「地主候选」，
      // 再由其余几家轮流抢，每抢一次整局倍数翻一倍，抢到的人成为新地主。
      // 以前这里叫分一完就直接定地主，少了一整环节，倍数也永远只有 1/2/3 那三档。
      st.phase = 'rob';
      let cand = highSeat;
      let robMult = 1;
      // 叫分一落地倍数就该是叫的那几分：以前要等抢地主整圈问完才赋值，
      // 抢地主界面顶栏一直挂着「×1 / 底分 3」，看着像叫分没算进去
      st.mult = high;
      // 最多两圈：一圈里只要有人抢就把候选换掉、下一圈从新候选的下家重新问，
      // 两圈封顶已经是「抢 → 反抢」，再多就是无意义地互相抬价。
      for (let round = 0; round < 2; round++) {
        let robbed = false;
        for (let i = 1; i < seats; i++) {
          const s = (cand + i) % seats;
          const v: unknown = yield ask({ t: 'rob', seat: s, d: { cand, mult: robMult } });
          const on = Number(v) ? 1 : 0;
          st.rob[s] = on;
          st.acts[s] = on ? '抢地主' : '不抢';
          yield say({ ev: 'rob', seat: s, on });
          if (on) {
            cand = s;
            robMult *= 2;
            st.mult = high * robMult; // 谁抢谁把倍数当场翻上去，别等整圈问完
            robbed = true;
            break;
          }
        }
        if (!robbed) break;
      }
      st.landlord = cand;
      st.mult = high * robMult;
      // 叫分/抢地主气泡到此为止，地主定了就换成出牌阶段的提示
      st.acts = new Array(seats).fill(null) as (string | null)[];
      st.trick = [];
      st.hand[cand] = [...st.hand[cand], ...st.bottom].sort(sortCard(st));
      st.turn = cand;
      yield say({ ev: 'landlord', seat: cand, bottom: st.bottom.slice() });

      // 加倍：从地主开始逐个问，抢到 3 分的人也可以选择不加倍
      st.phase = 'dbl';
      st.dbl = new Array(seats).fill(0) as number[];
      for (let i = 0; i < seats; i++) {
        const s = (cand + i) % seats;
        const v: unknown = yield ask({ t: 'dbl', seat: s, d: {} });
        const nv = Number(v);
        const on = nv === 1 || nv === 2 ? 1 : 0;
        // 旧录像里 nv===2 是「加倍并明牌」，明牌已经挪到前面的 show 阶段，
        // 这里再收到 2 就只当加倍，别把明牌重复翻一次
        st.dbl[s] = on;
        st.acts[s] = on ? '加倍' : '不加倍';
        yield say({ ev: 'dbl', seat: s, on, ming: 0 });
      }
      st.acts = new Array(seats).fill(null) as (string | null)[];
      st.phase = 'play';
      st.turn = highSeat;

      // 出牌
      while (st.winner < 0) {
        const s = st.turn;
        if (!st.hand[s].length) {
          // 兜底：这一家已经出完了（比如兜底出牌把最后一张打掉），直接收局
          st.winner = s;
          break;
        }
        const last = st.last as DzState['last'];
        const free = !last || last.seat === s;
        const cardsRaw: number[] = yield ask({ t: 'play', seat: s, d: { free, last: last ? { seat: last.seat, cards: last.cards } : null } });
        // 去重：同一个牌号传两次会凑出假牌型，apply 又只删掉一张，手牌就对不上了
        const cards = Array.isArray(cardsRaw)
          ? [...new Set(cardsRaw.filter((c) => typeof c === 'number'))].filter((c) => st.hand[s].includes(c))
          : [];
        const pat = cards.length ? detect(cards.map((c) => rank[c])) : null;
        const legal = cards.length ? (st.hand[s].length > 0 && pat && beats(free ? null : st.last!.pat, pat)) : !free;
        if (!legal) {
          // 不合法（正常不会走到，兜底按过牌/最小单张）
          if (free) {
            // 轮到自己出牌时规矩是必须出，不许「不出」：
            // 托管兜底要是也拿不出手，就强制打手里最小的那一张
            const auto2 = autoPlay(st, s);
            const c = auto2.length ? auto2 : [st.hand[s][0]];
            if (!c.length) {
              applyPass(st, s);
              st.acts[s] = '不出';
              yield say({ ev: 'pass', seat: s });
            } else {
              const left2 = apply(st, s, c);
              st.acts[s] = null;
              yield say({ ev: 'play', seat: s, cards: c });
              if (left2 === 0) {
                st.winner = s;
                break;
              }
            }
          } else {
            st.acts[s] = passAct(st, s);
            applyPass(st, s);
            yield say({ ev: 'pass', seat: s });
          }
        } else if (!cards.length) {
          st.acts[s] = passAct(st, s);
          applyPass(st, s);
          yield say({ ev: 'pass', seat: s });
        } else {
          const left = apply(st, s, cards);
          st.acts[s] = null;
          yield say({ ev: 'play', seat: s, cards, kind: pat!.k });
          if (left === 0) {
            st.winner = s;
            break;
          }
        }
      }

      // 结算
      st.phase = 'over';
      const li = st.landlord;
      const lwin = st.winner === li;
      let mult = st.mult * Math.pow(2, st.bombs);
      const spring = isSpring(lwin, st.played, st.farmerPlayed);
      if (lwin && st.farmerPlayed === 0) mult *= 2; // 春天
      if (!lwin && st.played <= 1) mult *= 2; // 反春天
      st.finalMult = mult;
      st.spring = spring;
      // 加倍与明牌都只翻「自己那一份」，不牵动其他玩家的倍数
      const dblOf = (s: number) => (st.dbl[s] ? 2 : 1) * (st.ming[s] ? 2 : 1);
      st.result = [];
      const liMul = mult * dblOf(li);
      let liScore = 0;
      for (let s = 0; s < seats; s++) {
        if (s === li) continue;
        // 农民自己加倍只翻他和地主这一份
        const score = (lwin ? -1 : 1) * liMul * dblOf(s);
        liScore -= score;
        st.result.push({ seat: s, score });
      }
      st.result.unshift({ seat: li, score: liScore });
      st.result.sort((a, b) => a.seat - b.seat);
      yield say({
        ev: 'over',
        winner: st.winner,
        landlordWin: lwin,
        mult,
        won: st.result.filter((x) => x.score > 0).map((x) => x.seat),
        result: st.result,
      });
      return;
    }
  }

  return { state: st, flow: run() };
}

/** 过牌时给个准确的气泡：真压不过写「要不起」，自己选择不要写「不出」 */
function passAct(st: DzState, seat: number): string {
  const last = st.last;
  if (!last || last.seat === seat) return '不出';
  return genMoves(st.hand[seat], st.rank).some((m) => beats(last.pat, m.pat)) ? '不出' : '要不起';
}

function sortCard(st: DzState) {
  return (a: number, b: number) => st.rank[a] - st.rank[b] || st.suit[a] - st.suit[b];
}

function apply(st: DzState, seat: number, cards: number[]): number {
  const pat = detect(cards.map((c) => st.rank[c]))!;
  st.hand[seat] = st.hand[seat].filter((c) => !cards.includes(c));
  if (pat.k === 'bomb' || pat.k === 'rocket') st.bombs++;
  st.last = { seat, cards: cards.slice(), pat };
  // 记牌器：出的每张牌都记一次账，重开一局会整体重置
  for (const c of cards) st.used[st.rank[c]] = (st.used[st.rank[c]] || 0) + 1;
  // 同一墩里同一家可能出过不止一手（被别人压过后又压回去），桌面上只留他最新那手
  const at = st.trick.findIndex((x) => x.seat === seat);
  if (at >= 0) st.trick[at] = { seat, cards: cards.slice() };
  else st.trick.push({ seat, cards: cards.slice() });
  st.passes = 0;
  if (seat === st.landlord) st.played++;
  else st.farmerPlayed++;
  st.turn = (seat + 1) % st.seats;
  return st.hand[seat].length;
}

function applyPass(st: DzState, seat: number) {
  st.passes++;
  if (st.passes >= st.seats - 1) {
    // 其余都过，轮回最后出牌的人自由出；这一墩的牌从桌面上收走，
    // 但留一份给界面做「上一手」回看，不然玩家想不起刚才压的是什么牌型
    st.prev = { seat: st.last!.seat, cards: st.last!.cards.slice() };
    st.turn = st.last!.seat;
    st.passes = 0;
    st.trick = [];
  } else {
    st.turn = (seat + 1) % st.seats;
  }
}

export function view(st: DzState, seat: number) {
  return {
    game: 'doudizhu',
    seats: st.seats,
    decks: st.decks,
    phase: st.phase,
    hand: st.hand[seat] || [],
    counts: st.hand.map((h) => h.length),
    turn: st.turn,
    landlord: st.landlord,
    last: st.last ? { seat: st.last.seat, cards: st.last.cards, kind: st.last.pat.k } : null,
    bottom: st.landlord >= 0 ? st.bottom : null,
    mult: st.mult,
    finalMult: st.finalMult,
    spring: st.spring,
    dbl: st.dbl,
    ming: st.ming,
    rob: st.rob || [],
    // 有人明牌就把那几张牌亮出来（锁步下每家本地都有整局，藏在 view 里只是不让看）
    shown: (st.ming || []).some((x) => x) ? st.hand.map((h, i) => ((st.ming || [])[i] ? h : null)) : null,
    bombs: st.bombs,
    bid: st.bid,
    // 抢地主翻了几倍：叫分和抢地主拆开写，界面才能说清「叫分 3 · 抢地主 ×2」
    robMul: st.bid > 0 ? st.mult / st.bid : st.mult,
    winner: st.winner,
    result: st.result,
    acts: st.acts,
    trick: st.trick,
    rank: st.rank,
    suit: st.suit,
    used: st.used,
    prev: st.prev,
  };
}

function def(id: string, name: string, decks: number, seats: number, desc: string): GameDef {
  return {
    id,
    name,
    min: seats,
    max: seats,
    desc,
    create: (cfg) => create({ ...cfg, seats, opts: { ...(cfg.opts || {}), decks } }),
    view,
    ai: (st: DzState, a: Ask) =>
      a.t === 'show'
        ? aiShow(st, a.seat)
        : a.t === 'bid'
        ? aiBid(st, a.seat)
        : a.t === 'rob'
          ? aiRob(st, a.seat)
          : a.t === 'dbl'
            ? aiDbl(st, a.seat)
            : aiPlay(st, a.seat),
    // 加倍这一问的答案是 0/1，不是牌：以前漏了这一支，托管时把一手牌当答案交上去，
    // 靠 Number(数组) 恰好算成 NaN 才没把整局带歪。写清楚。
    auto: (st: DzState, a: Ask) =>
      a.t === 'show'
        ? 0
        : a.t === 'bid'
        ? ((a.d?.high ?? 0) === 0 ? 1 : 0)
        : a.t === 'rob'
          ? 0
          : a.t === 'dbl'
            ? 0
            : autoPlay(st, a.seat),
  };
}

export const doudizhu3 = def('ddz3', '斗地主', 1, 3, '三人一副牌，地主对两农');
export const doudizhu4 = def('ddz4', '四人斗地主', 2, 4, '四人两副牌，地主对三农');
