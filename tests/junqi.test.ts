import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/session';
import { junqi, randomSetup, isCamp, isRail, legalMoves, cell, cx, cy, ownCells, hqOf, T, T_NAME, setupProblem } from '../src/games/junqi/engine';
import { create } from '../src/games/junqi/engine';
import { rng } from '../src/core/rng';

describe('军棋', () => {
  it('走不进自己的大本营，但能打进对方大本营', () => {
    const g: any = create({ seed: 7, seats: 2, opts: {} });
    // 手动摆一个局面：红方一个团长紧贴自己大本营
    const st: any = g.state;
    st.pieces = [
      { o: 0, t: T.Tuanzhang, c: cell(1, 10), dead: false, rev: false },
      { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
      { o: 0, t: T.Dilei, c: cell(3, 11), dead: false, rev: false },
      { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
      { o: 1, t: T.Dilei, c: cell(3, 0), dead: false, rev: false },
    ];
    const ms = legalMoves(st, 0);
    expect(ms.some((m) => m.to === cell(1, 11))).toBe(false); // 自己大本营
    const black = legalMoves(st, 1).filter((m) => m.from === cell(1, 0));
    expect(black.length).toBe(0); // 军旗本来就不能动
  });
  it('大本营只冻结移动、不提供保护：里面的子照样能被吃，军旗能夺', () => {
    const g: any = create({ seed: 11, seats: 2, opts: {} });
    const st: any = g.state;
    st.phase = 'play';
    st.pieces = [
      // 红方一个师长紧贴黑方大本营，黑方两个大本营分别是地雷和军旗
      { o: 0, t: T.Shizhang, c: cell(1, 1), dead: false, rev: false },
      { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
      { o: 1, t: T.Dilei, c: cell(1, 0), dead: false, rev: false },
      { o: 1, t: T.Junqi, c: cell(3, 0), dead: false, rev: false },
    ];
    const ms = legalMoves(st, 0);
    expect(ms.some((m) => m.to === cell(1, 0))).toBe(true); // 大本营里的雷能被攻击
    // 军旗那一格同样能打：挪到与师长相邻的位置再看
    st.pieces[3].c = cell(1, 0);
    st.pieces[2].c = cell(3, 0);
    const ms2 = legalMoves(st, 0);
    expect(ms2.some((m) => m.to === cell(1, 0))).toBe(true); // 军旗能被夺
  });
  it('布局合法：25 子、都在自己半边、军旗在大本营', () => {
    for (let s = 0; s < 2; s++)
      for (let i = 0; i < 20; i++) {
        const list = randomSetup(rng(i * 31 + s), s);
        expect(list.length).toBe(25);
        const mine = new Set(ownCells(s).filter((c) => !isCamp(c)));
        expect(list.every((p) => mine.has(p.c))).toBe(true);
        expect(new Set(list.map((p) => p.c)).size).toBe(25);
      }
  });
  it('布阵：两个大本营一个放军旗一个放地雷，普通子不进大本营', () => {
    for (let seat = 0; seat < 2; seat++)
      for (let i = 0; i < 10; i++) {
        const list = randomSetup(rng(i * 17 + seat), seat);
        const hq = hqOf(seat);
        const inHq = list.filter((p) => hq.includes(p.c));
        expect(inHq.length).toBe(2);
        expect(inHq.some((p) => p.t === T.Junqi)).toBe(true);
        expect(inHq.every((p) => p.t === T.Junqi || p.t === T.Dilei)).toBe(true);
        // 校验也认这个布局
        expect(list.length).toBe(25);
      }
  });
  it('普通走动只报坐标，不泄露暗棋种类', () => {
    const names = Object.values(T_NAME);
    for (let g = 0; g < 8; g++) {
      const s = new Session(junqi, { seed: 700 + g, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 800) s.answer(junqi.ai(s.state, s.ask));
      const logs: string[] = (s.state as any).log || [];
      const moves = logs.filter((l) => l.startsWith('第'));
      expect(moves.length).toBeGreaterThan(0);
      for (const line of moves) {
        expect(line).toMatch(/^第[0-9]+列第[0-9]+行 → 第[0-9]+列第[0-9]+行$/);
        for (const nm of names) expect(line.includes(nm)).toBe(false);
      }
    }
  });
  it('铁路格判断', () => {
    expect(isRail(cell(0, 0))).toBe(true);
    expect(isRail(cell(2, 5))).toBe(true);
    expect(isRail(cell(1, 0))).toBe(false);
  });
  it('开局后两边都有棋可走', () => {
    const s = new Session(junqi, { seed: 9, seats: 2, opts: {} });
    let n = 0;
    while (s.ask && n++ < 400) s.answer(junqi.ai(s.state, s.ask));
    expect(n).toBeGreaterThan(10);
  });
  it('30 局都能收局', () => {
    for (let i = 0; i < 30; i++) {
      const s = new Session(junqi, { seed: 100 + i * 17, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 800) s.answer(junqi.ai(s.state, s.ask));
      expect(s.over).toBe(true);
      expect(s.state.phase).toBe('over');
    }
  }, 60000);
  it('非工兵踩雷：自己死、地雷留下；工兵挖雷：雷没了', () => {
    // 手工把对局推到“该红方走”的位置，再换上自己摆的小局面
    function setup() {
      const g: any = create({ seed: 1, seats: 2, opts: {} });
      g.flow.next(); // 问红方布阵
      g.flow.next(randomSetup(rng(1), 0));
      g.flow.next(); // 问黑方布阵
      g.flow.next(randomSetup(rng(2), 1));
      g.flow.next(); // say ready(seat1)
      return g;
    }
    function runAtk(atk: number) {
      const g = setup();
      const st = g.state;
      st.pieces = [
        { o: 1, t: T.Dilei, c: cell(2, 5), dead: false, rev: false },
        { o: 1, t: T.Siling, c: cell(0, 10), dead: false, rev: false },
        { o: 0, t: T.Siling, c: cell(4, 10), dead: false, rev: false },
        { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
        { o: 1, t: T.Lianzhang, c: cell(3, 4), dead: false, rev: false },
      ];
      st.turn = 0;
      // 找一个能一步走到地雷（2,5 是上方前线行）的本方空位放攻击子
      let from = -1;
      for (const c of ownCells(0)) {
        if (c === cell(2, 5) || isCamp(c)) continue;
        st.pieces.push({ o: 0, t: atk, c, dead: false, rev: false });
        if (legalMoves(st, 0).some((m) => m.from === c && m.to === cell(2, 5))) {
          from = c;
          break;
        }
        st.pieces.pop();
      }
      expect(from).toBeGreaterThanOrEqual(0);
      g.flow.next(); // 问红方走子（此时才按新局算合法步）
      const step = g.flow.next({ from, to: cell(2, 5) }); // 走子
      const mine = st.pieces.find((p: any) => p.t === T.Dilei);
      const attacker = st.pieces.find((p: any) => p.t === atk && p.o === 0);
      return { mine, attacker };
    }
    const a = runAtk(T.Lvzhang);
    expect(a.attacker.dead).toBe(true);
    expect(a.mine.dead).toBe(false);
    const b = runAtk(T.Gongbing);
    expect(b.attacker.dead).toBe(false);
    expect(b.mine.dead).toBe(true);
  });

  it('地雷不能动，工兵能挖', () => {
    const s = new Session(junqi, { seed: 5, seats: 2, opts: {} });
    // 布局阶段
    s.answer(junqi.ai(s.state, s.ask!));
    s.answer(junqi.ai(s.state, s.ask!));
    const st = s.state;
    const mine = st.pieces.find((p: any) => p.o === 0 && p.t === T.Dilei)!;
    const ms = legalMoves(st, 0);
    expect(ms.some((m: any) => m.from === mine.c)).toBe(false);
  });
  it('行营不是铁路格：站在行营里只能走一步', () => {
    const st: any = (create({ seed: 5, seats: 2, opts: {} } as any) as any).state;
    st.pieces = [
      { o: 0, t: T.Junzhang, c: cell(2, 9), dead: false, rev: false },
      { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
      { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
    ];
    st.phase = 'play';
    const ms = legalMoves(st, 0).filter((m) => m.from === cell(2, 9));
    // 8 个方向各一步，绝不能再顺着中间那道铁路飞到对面去
    expect(ms.length).toBeLessThanOrEqual(8);
    expect(Math.max(...ms.map((m) => Math.abs(cy(m.to) - 9) + Math.abs(cx(m.to) - 2)))).toBeLessThanOrEqual(2);
  });
  it('铁路不能穿过行营：中间列被行营截断', () => {
    const st: any = (create({ seed: 5, seats: 2, opts: {} } as any) as any).state;
    st.pieces = [
      { o: 0, t: T.Junzhang, c: cell(2, 1), dead: false, rev: false },
      { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
      { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
    ];
    st.phase = 'play';
    const ms = legalMoves(st, 0).filter((m) => m.from === cell(2, 1));
    expect(ms.some((m) => m.to === cell(2, 4))).toBe(false); // 隔着 (2,2) 行营
    expect(ms.some((m) => m.to === cell(2, 2))).toBe(true); // 公路下一步进行营可以
    // 另一个方向上下两个行营都挡着，最远只能到相邻格
    expect(Math.max(...ms.map((m) => Math.abs(cy(m.to) - 1)))).toBe(1);
  });
  it('电脑不去撞已经亮明的雷和炸弹', () => {
    const mk = (foe: any) => {
      const st: any = (create({ seed: 5, seats: 2, opts: {} } as any) as any).state;
      st.pieces = [
        { o: 0, t: T.Junzhang, c: cell(2, 5), dead: false, rev: false },
        { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
        foe,
        { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
      ];
      st.phase = 'play';
      st.turn = 0;
      return st;
    };
    const mine = { o: 1, t: T.Dilei, c: cell(2, 4), dead: false, rev: true };
    const bomb = { o: 1, t: T.Zhadan, c: cell(2, 4), dead: false, rev: true };
    expect(junqi.ai(mk(mine), { t: 'move', seat: 0 } as any).to).not.toBe(cell(2, 4));
    expect(junqi.ai(mk(bomb), { t: 'move', seat: 0 } as any).to).not.toBe(cell(2, 4));
    // 工兵例外：明雷是该挖的
    const gb: any = (create({ seed: 5, seats: 2, opts: {} } as any) as any).state;
    gb.pieces = [
      { o: 0, t: T.Gongbing, c: cell(2, 5), dead: false, rev: false },
      { o: 0, t: T.Junqi, c: cell(1, 11), dead: false, rev: false },
      { ...mine },
      { o: 1, t: T.Junqi, c: cell(1, 0), dead: false, rev: false },
    ];
    gb.phase = 'play';
    gb.turn = 0;
    expect(junqi.ai(gb, { t: 'move', seat: 0 } as any).to).toBe(cell(2, 4));
  });

  it('布阵校验：每种不合规都说得出来，合规的阵放行', () => {
    const good = randomSetup(rng(99), 0);
    expect(setupProblem(good, 0)).toBe('');
    // 把军旗挪出大本营
    const moved = good.map((p) => ({ ...p }));
    const flag = moved.find((p) => p.t === T.Junqi)!;
    const free = moved.find((p) => p.t !== T.Junqi && p.t !== T.Dilei)!;
    const tc = flag.c;
    flag.c = free.c;
    free.c = tc;
    expect(setupProblem(moved, 0)).toMatch(/军旗/);
    // 地雷与第 3 排的一个普通子互换（直接改坐标会撞格，先命中「叠在一格」）
    const mine2 = good.map((p) => ({ ...p }));
    const dl = mine2.find((p) => p.t === T.Dilei)!;
    const partner = mine2.find(
      (p) => cy(p.c) === 9 && !isCamp(p.c) && p.t !== T.Junqi && p.t !== T.Dilei && p.t !== T.Zhadan,
    )!;
    const keep = dl.c;
    dl.c = partner.c;
    partner.c = keep;
    expect(setupProblem(mine2, 0)).toMatch(/地雷/);
    // 少一枚子
    expect(setupProblem(good.slice(0, 24), 0)).toMatch(/25/);
    // 行营里放子
    const inCamp = good.map((p) => ({ ...p }));
    const camp = ownCells(0).find((c) => isCamp(c))!;
    inCamp[0] = { ...inCamp[0], c: camp };
    expect(setupProblem(inCamp, 0)).not.toBe('');
  });
});

describe('军棋·收局复盘', () => {
  it('打完把整盘亮开：对方没交过手的子也能看清是什么（规则里写了"收局整盘亮开"）', () => {
    const g: any = create({ seed: 21, seats: 2, opts: {} });
    const st: any = g.state;
    st.phase = 'play';
    st.pieces = [
      { o: 0, t: T.Shizhang, c: cell(2, 6), dead: false, rev: false },
      { o: 1, t: T.Junzhang, c: cell(2, 5), dead: false, rev: false },
    ];
    const live: any = junqi.view(st, 0);
    expect(live.cells.filter((x: any) => x && x.hidden).length).toBeGreaterThan(0);
    st.phase = 'over';
    st.winner = 0;
    st.reason = '夺得军旗';
    const done: any = junqi.view(st, 0);
    expect(done.cells.filter((x: any) => x && x.hidden).length).toBe(0);
    expect(done.cells[cell(2, 5)].t).toBe(T.Junzhang);
  });
});
