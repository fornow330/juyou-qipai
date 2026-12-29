import { describe, expect, it } from 'vitest';
import { beats, detect } from '../src/games/doudizhu/engine';
import { allLegal, idx, kingsFacing, pseudoMoves, START } from '../src/games/xiangqi/engine';
import { applyMove as junqiApplyTest, cell, isCamp, isRail, legalMoves, view as junqiView } from '../src/games/junqi/engine';

/** 规则对照表：每一条都对着规则页的文案，平时跑局碰不全的边界在这里钉死。 */
const K = (a: number[]) => detect(a)?.k ?? null;
const empty = () => new Array(90).fill(0);
const xyOf = (n: number) => `${n % 9},${(n / 9) | 0}`;
const px = (b: number[], from: number) => pseudoMoves(b, from).map(xyOf).sort();

describe('斗地主牌型', () => {
  it('基本牌型', () => {
    expect([K([9]), K([9, 9]), K([9, 9, 9])]).toEqual(['single', 'pair', 'trio']);
    expect([K([9, 9, 9, 4]), K([9, 9, 9, 4, 4])]).toEqual(['trio1', 'trio2']);
    expect(K([9, 9, 9, 4, 4, 4])).toBeNull();
  });
  it('顺子与连对', () => {
    expect(K([3, 4, 5, 6, 7])).toBe('straight');
    expect(K([3, 4, 5, 6])).toBeNull();
    expect(K([11, 12, 13, 14, 15])).toBeNull(); // 顺子不能含 2
    expect(K([5, 5, 6, 6, 7, 7])).toBe('pairseq');
    expect(K([5, 5, 6, 6])).toBeNull();
  });
  it('炸弹、王炸、飞机、四带二', () => {
    expect([K([9, 9, 9, 9]), K([16, 17])]).toEqual(['bomb', 'rocket']);
    expect([K([9, 9, 9, 10, 10, 10]), K([9, 9, 9, 10, 10, 10, 3, 4]), K([9, 9, 9, 10, 10, 10, 3, 3, 4, 4])]).toEqual([
      'plane',
      'plane1',
      'plane2',
    ]);
    expect([K([9, 9, 9, 9, 3, 5]), K([9, 9, 9, 9, 3, 3, 5, 5])]).toEqual(['four1', 'four2']);
  });
  it('比大小：炸弹压一切非炸，王炸最大，同型同张数比点数', () => {
    expect(beats(detect([3, 4, 5, 6, 7]), detect([9, 9, 9, 9])!)).toBe(true);
    expect(beats(detect([9, 9, 9, 9]), detect([16, 17])!)).toBe(true);
    expect(beats(detect([16, 17]), detect([9, 9, 9, 9])!)).toBe(false);
    expect(beats(detect([9]), detect([10])!)).toBe(true);
    expect(beats(detect([9, 9, 9]), detect([10, 10])!)).toBe(false);
    expect(beats(detect([3, 4, 5, 6, 7]), detect([4, 5, 6, 7, 8, 9])!)).toBe(false);
    expect(beats(detect([14]), detect([15])!)).toBe(true);
  });
});

describe('象棋走法边界', () => {
  it('象眼被塞只剩另一路，且不过河', () => {
    const b = empty();
    b[idx(2, 9)] = 3;
    expect(px(b, idx(2, 9))).toEqual(['0,7', '4,7']);
    b[idx(3, 8)] = 7;
    expect(px(b, idx(2, 9))).toEqual(['0,7']);
    const c = empty();
    c[idx(4, 4)] = 3; // 红象在过河后的位置（非法站位）只能在自己半场走
    expect(px(c, idx(4, 4))).toEqual(['2,6', '6,6']);
  });
  it('炮必须隔一个子才能吃', () => {
    const b = empty();
    b[idx(0, 5)] = 6;
    b[idx(2, 5)] = 7;
    b[idx(4, 5)] = 13;
    const m = px(b, idx(0, 5));
    expect(m).toContain('4,5');
    expect(m).not.toContain('2,5');
    expect(m).toContain('1,5');
  });
  it('马被蹩腿只丢那两个点', () => {
    const b = empty();
    b[idx(4, 4)] = 4;
    b[idx(4, 3)] = 7;
    const m = px(b, idx(4, 4));
    expect(m.filter((s) => s === '3,2' || s === '5,2')).toEqual([]);
    expect(m.length).toBe(6);
  });
  it('兵未过河只能直走，过河才能横走', () => {
    const b = empty();
    b[idx(4, 6)] = 7;
    expect(px(b, idx(4, 6))).toEqual(['4,5']);
    b[idx(4, 3)] = 7;
    expect(px(b, idx(4, 3))).toEqual(['3,3', '4,2', '5,3']);
  });
  it('将帅照面', () => {
    const b = empty();
    b[idx(4, 0)] = 9;
    b[idx(4, 9)] = 1;
    expect(kingsFacing(b)).toBe(true);
    b[idx(4, 5)] = 7;
    expect(kingsFacing(b)).toBe(false);
  });
  it('开局双方各 44 个合法着法', () => {
    expect(allLegal(START, 0).length).toBe(44);
    expect(allLegal(START, 1).length).toBe(44);
  });
});

describe('军棋走法边界', () => {
  const mk = (pieces: any[]) => ({ seed: 1, pieces, turn: 0, last: null, phase: 'play', winner: -1, reason: '', quiet: 0, log: [], dead: [] }) as any;
  const tos = (st: any, from: number) => legalMoves(st, 0).filter((m) => m.from === from).map((m) => `${m.to % 5},${(m.to / 5) | 0}`);
  it('铁路直行贯通整列，不拐弯', () => {
    const st = mk([{ o: 0, t: 2, c: cell(0, 5), dead: false, rev: false }]);
    const m = tos(st, cell(0, 5));
    expect([m.includes('0,0'), m.includes('0,11')]).toEqual([true, true]);
    expect([isRail(cell(0, 5)), isRail(cell(2, 1)), isRail(cell(1, 2)), isCamp(cell(1, 2))]).toEqual([true, true, false, true]);
  });
  it('斜线只通行营：行营 8 方向，普通格 4 方向', () => {
    const camp = mk([{ o: 0, t: 6, c: cell(1, 7), dead: false, rev: false }]);
    expect(tos(camp, cell(1, 7)).length).toBe(8);
    const plain = mk([{ o: 0, t: 6, c: cell(1, 8), dead: false, rev: false }]);
    expect(tos(plain, cell(1, 8)).length).toBe(4);
  });
  it('地雷、军旗不动；进大本营即冻结；不能进自家大本营', () => {
    const st = mk([
      { o: 0, t: 11, c: cell(1, 10), dead: false, rev: false },
      { o: 0, t: 12, c: cell(1, 11), dead: false, rev: false },
    ]);
    expect(legalMoves(st, 0).length).toBe(0);
    const frozen = mk([{ o: 0, t: 2, c: cell(1, 11), dead: false, rev: false }]);
    expect(legalMoves(frozen, 0).length).toBe(0);
    const near = mk([{ o: 0, t: 2, c: cell(1, 10), dead: false, rev: false }]);
    expect(tos(near, cell(1, 10)).includes('1,11')).toBe(false);
  });
});

describe('军棋亮明', () => {
  const mk = (pieces: any[], extra: any = {}) =>
    ({ seed: 3, pieces, turn: 0, last: null, phase: 'play', winner: -1, reason: '', quiet: 0, log: [], dead: [], ...extra }) as any;
  const view = (st: any, seat: number) => junqiView(st, seat);

  it('没交过手的敌子不亮，交过手的两边都亮', () => {
    const st = mk([
      { o: 0, t: 4, c: cell(0, 6), dead: false, rev: false },
      { o: 1, t: 7, c: cell(0, 5), dead: false, rev: false },
      { o: 1, t: 8, c: cell(4, 5), dead: false, rev: false },
    ]);
    const v: any = view(st, 0);
    expect(v.cells[cell(0, 5)].hidden).toBe(true);
    expect(v.cells[cell(4, 5)].hidden).toBe(true);
    // 我方吃一次：旅长吃掉连长
    st.turn = 0;
    junqiApplyTest(st, cell(0, 6), cell(0, 5));
    const v2: any = view(st, 0);
    expect(v2.cells[cell(0, 5)].hidden).toBe(false);
    expect(v2.cells[cell(4, 5)].hidden).toBe(true); // 没交手的还是暗的
  });

  it('司令阵亡后该方军旗亮明', () => {
    const st = mk([
      { o: 0, t: 1, c: cell(0, 6), dead: false, rev: false }, // 我方司令
      { o: 1, t: 10, c: cell(0, 5), dead: false, rev: false }, // 敌方炸弹
      { o: 0, t: 12, c: cell(1, 11), dead: false, rev: false }, // 我方军旗
      { o: 1, t: 12, c: cell(1, 0), dead: false, rev: false }, // 敌方军旗
    ]);
    junqiApplyTest(st, cell(0, 6), cell(0, 5)); // 同归于尽
    const v: any = view(st, 0);
    expect(v.cells[cell(1, 11)].t).toBe(12); // 自己的旗，本来就知道
    // 反过来：敌方司令死掉，敌方军旗对我要亮
    const st2 = mk([
      { o: 1, t: 1, c: cell(4, 5), dead: false, rev: false },
      { o: 0, t: 10, c: cell(4, 6), dead: false, rev: false },
      { o: 1, t: 12, c: cell(1, 0), dead: false, rev: false },
    ]);
    st2.turn = 0;
    junqiApplyTest(st2, cell(4, 6), cell(4, 5));
    const v2: any = view(st2, 0);
    expect(v2.cells[cell(1, 0)].hidden).toBe(false);
  });

  it('收局时整盘亮开', () => {
    const st = mk(
      [
        { o: 0, t: 2, c: cell(0, 6), dead: false, rev: false },
        { o: 1, t: 11, c: cell(4, 5), dead: false, rev: false },
        { o: 1, t: 12, c: cell(1, 0), dead: false, rev: false },
      ],
      { phase: 'over', winner: 0, reason: '夺得军旗' },
    );
    const v: any = view(st, 0);
    expect(v.cells[cell(1, 0)].hidden).toBe(false);
    expect(v.cells[cell(4, 5)].hidden).toBe(false);
  });
});
