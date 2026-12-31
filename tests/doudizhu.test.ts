import { describe, expect, it } from 'vitest';
import { Session, type GameDef } from '../src/core/session';
import { doudizhu3, doudizhu4, isSpring, detect, genMoves, beats, bidLevel, handPower, hintMoves } from '../src/games/doudizhu/engine';

export function playAll(def: GameDef, cfg: { seed: number; seats: number; opts?: any }, guard = 5000) {
  const s = new Session(def, { seed: cfg.seed, seats: cfg.seats, opts: cfg.opts || {} });
  let n = 0;
  while (s.ask && n++ < guard) {
    s.answer(def.ai(s.state, s.ask));
  }
  return s;
}

describe('自由出牌必须出', () => {
  it('手上只剩一手纯炸弹时，自由出牌也不能返回「不出」', () => {
    // 一副牌里四张 3 是炸弹；把 0 号手牌造成只剩这四张，轮到他自由出牌
    const rank = new Array(54).fill(0);
    rank[0] = rank[1] = rank[2] = rank[3] = 3;
    const st: any = {
      hand: [[0, 1, 2, 3], [10, 11], [20, 21]],
      rank,
      suit: new Array(54).fill(0),
      landlord: 0,
      last: null,
      bombs: 0,
    };
    const mv = doudizhu3.ai(st, { t: 'play', seat: 0, d: { free: true, last: null } } as any);
    expect(mv.length).toBe(4);
    expect(detect(mv.map((id: number) => rank[id]))!.k).toBe('bomb');
  });
  it('手上只剩王炸时同理', () => {
    const rank = new Array(54).fill(0);
    rank[52] = 16; // 小王
    rank[53] = 17; // 大王
    const st: any = {
      hand: [[52, 53], [10, 11], [20, 21]],
      rank,
      suit: new Array(54).fill(0),
      landlord: 0,
      last: null,
      bombs: 0,
    };
    const mv = doudizhu3.ai(st, { t: 'play', seat: 0, d: { free: true, last: null } } as any);
    expect(mv.length).toBe(2);
    expect(detect(mv.map((id: number) => rank[id]))!.k).toBe('rocket');
  });
});

describe('叫分档：两副牌不能照搬一副牌阈值', () => {
  it('两副牌 25 张的牌力中位数（12 分）只够叫 1 分，不该喊 3 分', () => {
    expect(bidLevel(12, 25)).toBe(1);
    expect(bidLevel(14, 25)).toBe(2);
    expect(bidLevel(18, 25)).toBe(3);
  });
  it('一副牌 17 张仍按 5/8/11 三档', () => {
    expect(bidLevel(5, 17)).toBe(1);
    expect(bidLevel(8, 17)).toBe(2);
    expect(bidLevel(11, 17)).toBe(3);
  });
  it('两副牌 5 张同点算炸弹，要进牌力分', () => {
    const rank: number[] = [];
    const hand: number[] = [];
    // 5 张 7 + 一张 3，共 6 张
    for (let i = 0; i < 5; i++) { hand.push(i); rank.push(7); }
    hand.push(9); rank.push(3);
    expect(handPower(hand, rank)).toBe(3); // 只有一个炸弹的 3 分
  });
});

describe('跟牌策略：不越级、不拆牌型', () => {
  it('手里只有 2 能压一张 3 时，宁可过也不白扔 2', () => {
    const rank = new Array(54).fill(0);
    rank[0] = 3; // 地主出的那张 3
    rank[1] = rank[2] = rank[3] = 3; // 农民的三个 3
    rank[4] = 15; // 农民的 2
    const st: any = {
      hand: [[0], [1, 2, 3, 4], [10, 11, 12]],
      rank,
      suit: new Array(54).fill(0),
      landlord: 0,
      last: { seat: 0, cards: [0], pat: detect([3]) },
      bombs: 0,
    };
    const mv = doudizhu3.ai(st, { t: 'play', seat: 1 } as any);
    expect(mv).toEqual([]);
  });
  it('三条 5 加一张 6，跟单张 4 时先出 6，不许拆三条', () => {
    const rank = new Array(54).fill(0);
    rank[0] = 4;
    rank[1] = rank[2] = rank[3] = 5;
    rank[4] = 6;
    const st: any = {
      hand: [[0], [1, 2, 3, 4], [10, 11, 12]],
      rank,
      suit: new Array(54).fill(0),
      landlord: 0,
      last: { seat: 0, cards: [0], pat: detect([4]) },
      bombs: 0,
    };
    const mv = doudizhu3.ai(st, { t: 'play', seat: 1 } as any);
    expect(mv.length).toBe(1);
    expect(st.rank[mv[0]]).toBe(6);
  });
});

describe('斗地主', () => {
  it('同一个牌号传两次不会变出两张牌', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 6; g++) {
        const s = new Session(def, { seed: 900 + g, seats: def.min, opts: {} });
        let n = 0;
        while (s.ask && n++ < 2000) {
          const a = s.ask;
          if (a.t === 'play' && a.d.free) {
            const hand: number[] = s.state.hand[a.seat];
            const before = hand.length;
            const c = hand[0];
            s.answer([c, c, c]); // 同一张牌点三次
            const after: number[] = s.state.hand[a.seat];
            // 要么打掉 1 张，要么这一手直接结束
            expect(before - after.length === 1 || s.state.winner === a.seat).toBe(true);
            if (s.state.last && s.state.last.seat === a.seat) expect(new Set(s.state.last.cards).size).toBe(s.state.last.cards.length);
            continue;
          }
          s.answer(def.ai(s.state, s.ask));
        }
      }
    }
  }, 60000);
  it('手里只剩一张时收到乱答，也不能把整局卡死（桌上不许出现空牌）', () => {
    // 复现过的问题：兜底出牌把最后一张打掉却没判赢，下一轮这家手里没牌，
    // 生成出 undefined 的「牌」摆到桌上，三家互相过牌，整局永远走不完
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 20; g++) {
        const s = new Session(def, { seed: 7700 + g, seats: def.min, opts: {} });
        let n = 0;
        while (s.ask && n++ < 4000) {
          const a = s.ask;
          s.answer(a.t === 'play' ? [9999] : def.ai(s.state, a));
        }
        expect(s.state.phase).toBe('over');
        if (s.state.last) {
          for (const c of s.state.last.cards) expect(typeof c).toBe('number');
        }
      }
    }
  }, 60000);
  it('春天/反春天的判定边界', () => {
    expect(isSpring(true, 5, 0)).toBe(true); // 地主赢、农民一手没出 = 春天
    expect(isSpring(true, 5, 1)).toBe(false); // 农民出过一手就不算
    expect(isSpring(false, 1, 6)).toBe(true); // 农民赢、地主只出一手 = 反春天
    expect(isSpring(false, 2, 6)).toBe(false);
    expect(isSpring(false, 0, 6)).toBe(true); // 地主一手没出也算
  });
  it('结算倍数对得上（春天也算进去）', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 12; g++) {
        const s = new Session(def, { seed: 950 + g, seats: def.min, opts: {} });
        let n = 0;
        while (s.ask && n++ < 3000) s.answer(def.ai(s.state, s.ask));
        const unit = def.min - 1;
        const st: any = s.state;
        const mult: number = st.finalMult;
        const li = st.landlord;
        const dm = (x: number) => (st.dbl[x] ? 2 : 1) * (st.ming[x] ? 2 : 1);
        let liScore = 0;
        for (const r of st.result) {
          if (r.seat === li) continue;
          expect(Math.abs(r.score)).toBe(mult * dm(li) * dm(r.seat));
          liScore -= r.score;
        }
        expect(st.result.find((r: any) => r.seat === li).score).toBe(liScore);
        expect(Math.abs(liScore)).toBeGreaterThanOrEqual(unit * mult);
        expect(st.result.reduce((a: number, r: any) => a + r.score, 0)).toBe(0);
      }
    }
  }, 60000);
  it('明牌只翻自己那一份，不牵动其他玩家', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 10; g++) {
        const s = new Session(def, { seed: 4100 + g, seats: def.min, opts: {} });
        // 明牌在 v0.7.49 挪到了发牌之后、叫分之前单独问，不再是加倍按钮上的选项
        let mingSeat = -1;
        let n = 0;
        while (s.ask && n++ < 3000) {
          const a: any = s.ask;
          if (a.t === 'show') {
            if (mingSeat < 0 && a.seat !== (s.state as any).landlord) {
              mingSeat = a.seat;
              s.answer(1); // 明牌
            } else s.answer(0);
          } else if (a.t === 'dbl') {
            s.answer(0); // 明牌和加倍是两件事，这里一律不加倍
          } else s.answer(def.ai(s.state, a));
        }
        const st: any = s.state;
        expect(mingSeat).toBeGreaterThanOrEqual(0);
        expect(st.ming[mingSeat]).toBe(1);
        // finalMult（基础倍数）里不该再含明牌那一档
        expect(st.finalMult).toBe(st.mult * Math.pow(2, st.bombs) * (st.spring ? 2 : 1));
        const dbl = (x: number) => (st.dbl[x] ? 2 : 1) * (st.ming[x] ? 2 : 1);
        for (const r of st.result) {
          if (r.seat === st.landlord) continue;
          expect(Math.abs(r.score)).toBe(st.finalMult * dbl(st.landlord) * dbl(r.seat));
        }
        expect(st.result.reduce((a: number, r: any) => a + r.score, 0)).toBe(0);
      }
    }
  }, 60000);
  it('地主定了先问加倍，每座位只问一次且答案只能是 0/1', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 8; g++) {
        const s = new Session(def, { seed: 3300 + g, seats: def.min, opts: {} });
        const seen = new Map<number, number>();
        let n = 0;
        let phaseOk = true;
        while (s.ask && n++ < 3000) {
          const a: any = s.ask;
          if (a.t === 'dbl') {
            phaseOk = phaseOk && s.state.phase === 'dbl';
            seen.set(a.seat, (seen.get(a.seat) || 0) + 1);
            s.answer(g % 2);
          } else {
            s.answer(def.ai(s.state, a));
          }
        }
        expect(phaseOk).toBe(true);
        expect(seen.size).toBe(def.min);
        for (const v of seen.values()) expect(v).toBe(1);
        expect(s.state.phase).toBe('over');
      }
    }
  }, 60000);

  it('地主加倍把全局翻倍，农民加倍只翻自己那份', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 6; g++) {
        const s = new Session(def, { seed: 7700 + g, seats: def.min, opts: {} });
        let n = 0;
        while (s.ask && n++ < 3000) {
          const a: any = s.ask;
          // 地主加倍，农民一律不加倍；明牌一律不开（否则基础倍数会被 AI 自己翻上去）
          if (a.t === 'show') s.answer(0);
          else if (a.t === 'dbl') s.answer(a.seat === s.state.landlord ? 1 : 0);
          else s.answer(def.ai(s.state, a));
        }
        const st: any = s.state;
        const li = st.landlord;
        const base = st.finalMult;
        for (const r of st.result) {
          if (r.seat === li) continue;
          // 地主加倍 → 每个农民这一份都翻倍；农民自己没加倍，不再叠
          expect(Math.abs(r.score)).toBe(base * 2);
        }
        expect(st.result.reduce((a: number, r: any) => a + r.score, 0)).toBe(0);
      }
    }
  }, 60000);

  it('农民不压队友的牌（只剩一手能走完的除外）', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (let g = 0; g < 25; g++) {
        const s = new Session(def, { seed: 600 + g, seats: def.min, opts: {} });
        let n = 0;
        while (s.ask && n++ < 3000) {
          const a = s.ask;
          const st: any = s.state;
          if (a.t === 'play' && !a.d.free && st.last && st.last.seat !== a.seat) {
            const both = st.landlord !== a.seat && st.landlord !== st.last.seat;
            const p = def.ai(st, a);
            if (both && Array.isArray(p) && p.length) {
              // 唯一例外：这一手正好把手牌走空，能直接赢
              expect(p.length).toBe(st.hand[a.seat].length);
            }
          }
          s.answer(def.ai(st, s.ask));
        }
      }
    }
  }, 60000);
  it('牌型识别', () => {
    expect(detect([3])!.k).toBe('single');
    expect(detect([3, 3])!.k).toBe('pair');
    expect(detect([3, 3, 3])!.k).toBe('trio');
    expect(detect([3, 3, 3, 4])!.k).toBe('trio1');
    expect(detect([3, 3, 3, 4, 4])!.k).toBe('trio2');
    expect(detect([3, 4, 5, 6, 7])!.k).toBe('straight');
    expect(detect([3, 4, 5, 6])).toBe(null);
    expect(detect([3, 3, 4, 4, 5, 5])!.k).toBe('pairseq');
    expect(detect([3, 3, 3, 4, 4, 4])!.k).toBe('plane');
    expect(detect([3, 3, 3, 4, 4, 4, 5, 6])!.k).toBe('plane1');
    expect(detect([3, 3, 3, 4, 4, 4, 5, 5, 6, 6])!.k).toBe('plane2');
    expect(detect([3, 3, 3, 3])!.k).toBe('bomb');
    expect(detect([16, 17])!.k).toBe('rocket');
    // 两张同样的王不算王炸：两副牌里它就是普通对子
    expect(detect([16, 16])!.k).toBe('pair');
    expect(detect([17, 17])!.k).toBe('pair');
    expect(detect([16, 16, 17])).toBe(null);
    expect(detect([16, 16, 17, 17])!.k).toBe('rocket');
    expect(detect([14, 15, 16])).toBe(null);
    // 三张 2 带牌是合法的（2 只是不能进顺子/飞机）
    expect(detect([15, 15, 15, 3])!.k).toBe('trio1');
    expect(detect([15, 15, 15, 3, 3])!.k).toBe('trio2');
    // 四带一对也认
    expect(detect([9, 9, 9, 9, 5, 5])!.k).toBe('four1');
    // 两副牌：五到八张同点都是炸弹，张数多的更大
    const b4 = detect([9, 9, 9, 9])!;
    const b8 = detect([9, 9, 9, 9, 9, 9, 9, 9])!;
    expect(b8.k).toBe('bomb');
    expect(beats(b4, b8)).toBe(true);
    expect(beats(b8, b4)).toBe(false);
    // 同张数比点数：8 张 10 压得过 8 张 9，反过来不行
    expect(beats(detect([9, 9, 9, 9, 9, 9, 9, 9])!, detect([10, 10, 10, 10, 10, 10, 10, 10])!)).toBe(true);
    expect(beats(detect([10, 10, 10, 10, 10, 10, 10, 10])!, detect([9, 9, 9, 9, 9, 9, 9, 9])!)).toBe(false);
  });

  it('压牌', () => {
    expect(beats(detect([5])!, detect([6])!)).toBe(true);
    expect(beats(detect([6])!, detect([5])!)).toBe(false);
    expect(beats(detect([3, 4, 5, 6, 7])!, detect([4, 5, 6, 7, 8])!)).toBe(true);
    expect(beats(detect([14])!, detect([3, 3, 3, 3])!)).toBe(true);
    expect(beats(detect([3, 3, 3, 3])!, detect([16, 17])!)).toBe(true);
  });

  it('生成的都是合法牌型，且在手上', () => {
    const hand = [0, 1, 2, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 52, 53];
    const rank = hand.map((c) => (c === 52 ? 16 : c === 53 ? 17 : 3 + Math.floor(c / 4)));
    const moves = genMoves(hand, rank);
    expect(moves.length).toBeGreaterThan(5);
    for (const m of moves) {
      expect(m.cards.every((c) => hand.includes(c))).toBe(true);
      expect(detect(m.cards.map((c) => rank[c]))).not.toBeNull();
    }
  });

  it('三人 200 局跑得完、分数和为 0', () => {
    for (let i = 0; i < 200; i++) {
      const s = playAll(doudizhu3, { seed: i * 7 + 1, seats: 3 });
      expect(s.over).toBe(true);
      const tot = (s.state.result || []).reduce((a: number, x: any) => a + x.score, 0);
      expect(tot).toBe(0);
    }
  });

  it('四人 100 局跑得完', () => {
    for (let i = 0; i < 100; i++) {
      const s = playAll(doudizhu4, { seed: i * 13 + 3, seats: 4 });
      expect(s.over).toBe(true);
      const tot = (s.state.result || []).reduce((a: number, x: any) => a + x.score, 0);
      expect(tot).toBe(0);
    }
  });
});

describe('出牌提示', () => {
  // 假牌堆：牌 id 直接等于点数，同点数的多张牌用同一个 id（genMoves/detect 只看点数值）
  const rank = Array.from({ length: 18 }, (_, i) => i);
  it('需要跟单张时不会先甩炸弹', () => {
    const hand = [3, 3, 3, 3, 6, 9]; // 炸弹 3333 + 单 6 + 单 9
    const ms = hintMoves(hand, rank, detect([5])!);
    expect(ms.length).toBeGreaterThan(0);
    expect(ms[0].pat.k).toBe('single');
    expect(ms[0].pat.main).toBe(6);
  });
  it('不提示把炸弹拆开走单张', () => {
    const hand = [3, 3, 3, 3, 6];
    const ms = hintMoves(hand, rank, null);
    expect(ms[0].pat.k).not.toBe('bomb');
    expect(ms[0].pat.main).toBe(6);
  });
  it('能一把走完时先给走完的那一手', () => {
    const hand = [7, 8, 9, 10, 11, 12, 13]; // 一条 7-K 顺子，正好一手走完
    const ms = hintMoves(hand, rank, null);
    expect(ms[0].cards.length).toBe(hand.length);
    expect(ms[0].pat.k).toBe('straight');
  });
  it('只能靠炸弹才压得过时，提示照样给炸弹', () => {
    const hand = [3, 3, 3, 3];
    const ms = hintMoves(hand, rank, detect([15])!); // 上家出 2，只有炸弹能压
    expect(ms.length).toBe(1);
    expect(ms[0].pat.k).toBe('bomb');
  });
});

describe('超时托管', () => {
  // 假牌堆：牌 id 直接等于点数，同点数的多张牌用同一个 id
  const rank = Array.from({ length: 18 }, (_, i) => i);
  const mkSt = (hand: number[], last: any = null) => ({ hand: [hand, [], []], rank, last } as any);
  it('手里正好一手牌时托管直接出完', () => {
    // 一条 7-K 顺子，正好打完
    const st = mkSt([7, 8, 9, 10, 11, 12, 13]);
    const ans: any = doudizhu3.auto(st, { t: 'play', seat: 0, d: { free: true } } as any);
    expect(ans.length).toBe(7);
  });
  it('托管能压过上一手时也要一次出完', () => {
    const st = mkSt([8, 9, 10, 11, 12], { seat: 1, cards: [3, 4, 5, 6, 7], pat: detect([3, 4, 5, 6, 7]) });
    const ans: any = doudizhu3.auto(st, { t: 'play', seat: 0, d: { free: false } } as any);
    expect(ans.length).toBe(5);
  });
  it('压不过上一手时托管仍然不出', () => {
    const st = mkSt([8, 9, 10, 11, 12], { seat: 1, cards: [15], pat: detect([15]) });
    const ans: any = doudizhu3.auto(st, { t: 'play', seat: 0, d: { free: false } } as any);
    expect(ans.length).toBe(0);
  });
});

describe('重连重放', () => {
  it('斗地主用回答日志重放出来的局面与原来一致', () => {
    const s = new Session(doudizhu3, { seed: 4242, seats: 3, opts: {} });
    for (let i = 0; i < 40; i++) {
      const a = (s as any).ask;
      if (!a) break;
      (s as any).answer(doudizhu3.ai((s as any).state, a));
    }
    const r = Session.replay(doudizhu3, { seed: 4242, seats: 3, opts: {} }, (s as any).log);
    expect(r.ask ? r.ask.qid : -1).toBe((s as any).ask ? (s as any).ask.qid : -1);
    expect(JSON.stringify(r.state)).toBe(JSON.stringify((s as any).state));
  });
});

describe('超时托管', () => {
  it('加倍那一问给的是 0/1，不是一手牌', () => {
    // 托管的答案要交给「加倍 / 不加倍」判成 0，不能拿手牌数组去凑
    const s = new Session(doudizhu3, { seed: 99, seats: 3, opts: {} });
    for (let i = 0; i < 600 && s.ask; i++) {
      const a = s.ask;
      if (a.t === 'dbl') {
        const v = doudizhu3.auto(s.state, { t: a.t, seat: a.seat, d: a.d });
        expect(typeof v).toBe('number');
        expect(v === 0 || v === 1).toBe(true);
      }
      s.answer(doudizhu3.ai(s.state, { t: a.t, seat: a.seat, d: a.d }));
    }
  });

  it('全程托管能打到收局，不抛错也不卡死', () => {
    for (const def of [doudizhu3, doudizhu4]) {
      for (const seed of [1, 7, 42]) {
        const s = new Session(def, { seed, seats: def.max, opts: {} });
        let n = 0;
        while (s.ask && n++ < 4000) {
          const a = s.ask;
          s.answer(def.auto(s.state, { t: a.t, seat: a.seat, d: a.d }));
        }
        expect(s.over).toBe(true);
      }
    }
  });
});

describe('斗地主·两副牌牌型', () => {
  it('5~8 张同点都算炸弹，张数多的压张数少的', () => {
    expect(detect([3, 3, 3, 3, 3])?.k).toBe('bomb');
    expect(detect([3, 3, 3, 3, 3, 3, 3, 3])?.k).toBe('bomb');
    expect(detect([3, 3, 3, 3, 3])?.n).toBe(5);
    // 六张 3 压五张 A
    expect(beats({ k: 'bomb', main: 14, len: 1, n: 5 }, { k: 'bomb', main: 3, len: 1, n: 6 })).toBe(true);
    // 同样张数比点数
    expect(beats({ k: 'bomb', main: 14, len: 1, n: 5 }, { k: 'bomb', main: 3, len: 1, n: 5 })).toBe(false);
    // 炸弹压普通牌，普通牌压不动炸弹
    expect(beats({ k: 'pair', main: 15, len: 1, n: 2 }, { k: 'bomb', main: 3, len: 1, n: 4 })).toBe(true);
    expect(beats({ k: 'bomb', main: 3, len: 1, n: 4 }, { k: 'pair', main: 15, len: 1, n: 2 })).toBe(false);
  });

  it('两副牌的王炸＝四张王，两张同样的王只是对子', () => {
    expect(detect([16, 16, 17, 17])?.k).toBe('rocket');
    expect(detect([16, 16])?.k).toBe('pair');
    expect(detect([16, 17])?.k).toBe('rocket');
    // 王炸最大，四张 2 也压不住
    expect(beats({ k: 'bomb', main: 15, len: 1, n: 4 }, { k: 'rocket', main: 17, len: 1, n: 4 })).toBe(true);
    expect(beats({ k: 'rocket', main: 17, len: 1, n: 4 }, { k: 'bomb', main: 15, len: 1, n: 4 })).toBe(false);
  });

  it('飞机带单/带对只在张数对得上时成立', () => {
    // 333444 + 7 9 = 飞机带单
    expect(detect([3, 3, 3, 4, 4, 4, 7, 9])?.k).toBe('plane1');
    // 333444 + 77 99 = 飞机带对
    expect(detect([3, 3, 3, 4, 4, 4, 7, 7, 9, 9])?.k).toBe('plane2');
    // 张数不对就当不成飞机
    expect(detect([3, 3, 3, 4, 4, 4, 7])).toBeNull();
    // 2 不能进飞机
    expect(detect([14, 14, 14, 15, 15, 15])).toBeNull();
  });

  it('四带二：两单或一对，带三张不认', () => {
    expect(detect([9, 9, 9, 9, 3, 5])?.k).toBe('four1');
    expect(detect([9, 9, 9, 9, 3, 3])?.k).toBe('four1');
    expect(detect([9, 9, 9, 9, 3, 3, 5, 5])?.k).toBe('four2');
    expect(detect([9, 9, 9, 9, 3, 5, 6])).toBeNull();
  });

  it('顺子到 A 为止，2 和王不进顺子/连对', () => {
    expect(detect([10, 11, 12, 13, 14])?.k).toBe('straight');
    expect(detect([11, 12, 13, 14, 15])).toBeNull();
    expect(detect([13, 13, 14, 14, 15, 15])).toBeNull();
    expect(detect([3, 4, 5, 6])).toBeNull(); // 四张不成顺
  });
});

describe('抢地主：叫分之后还有一轮抢，抢一次倍数翻一倍', () => {
  it('三家都不抢时地主就是叫分最高的人，倍数等于叫分', () => {
    const s = new Session(doudizhu3, { seed: 8801, seats: 3, opts: {} });
    let robbed = false;
    while (s.ask) {
      const a = s.ask;
      // 抢地主这一问一律不抢；叫分照常抢 3 分，保证有人叫
      s.answer(a.t === 'rob' ? 0 : a.t === 'bid' ? 3 : doudizhu3.ai(s.state, a));
      if (a.t === 'rob') robbed = true;
      if ((s.state as any).phase === 'dbl') break;
    }
    const st: any = s.state;
    expect(robbed).toBe(true); // 叫分完确实问了抢地主
    expect(st.rob.every((x: number) => x === 0)).toBe(true);
    expect(st.mult).toBe(3);
  });

  it('有人抢时地主换成抢的人，倍数翻一倍', () => {
    const s = new Session(doudizhu3, { seed: 8802, seats: 3, opts: {} });
    let highSeat = -1;
    let robber = -1;
    while (s.ask) {
      const a = s.ask;
      if (a.t === 'bid') {
        s.answer(3);
        highSeat = a.seat;
      } else if (a.t === 'rob') {
        if (robber < 0) {
          robber = a.seat;
          s.answer(1);
        } else s.answer(0);
      } else s.answer(doudizhu3.ai(s.state, a));
      if ((s.state as any).phase === 'dbl') break;
    }
    const st: any = s.state;
    expect(robber).toBeGreaterThanOrEqual(0);
    expect(st.landlord).toBe(robber);
    expect(st.landlord).not.toBe(highSeat);
    expect(st.mult).toBe(6); // 3 分 × 抢一次 2
    expect(st.hand[robber].length).toBe(20); // 抢到的人拿了底牌
    expect(st.hand[highSeat].length).toBe(17);
  });

  it('最多抢两圈：第三家抢完之后不会再无限来回问', () => {
    const s = new Session(doudizhu3, { seed: 8803, seats: 3, opts: {} });
    let robAsks = 0;
    while (s.ask) {
      const a = s.ask;
      if (a.t === 'bid') s.answer(3);
      else if (a.t === 'rob') {
        robAsks++;
        s.answer(robAsks <= 2 ? 1 : 0); // 前两次都抢
      } else s.answer(doudizhu3.ai(s.state, a));
      if ((s.state as any).phase === 'dbl') break;
    }
    const st: any = s.state;
    expect(robAsks).toBeLessThanOrEqual(4); // 两圈 × 每圈最多两家（3 人局）
    expect(st.mult).toBe(3 * Math.pow(2, st.rob.filter((x: number) => x).length));
  });

  it('四人局抢完地主只剩 33 张、其余三家各 25 张', () => {
    const s = new Session(doudizhu4, { seed: 8804, seats: 4, opts: {} });
    let robber = -1;
    while (s.ask) {
      const a = s.ask;
      if (a.t === 'bid') s.answer(3);
      else if (a.t === 'rob') {
        if (robber < 0) {
          robber = a.seat;
          s.answer(1);
        } else s.answer(0);
      } else s.answer(doudizhu4.ai(s.state, a));
      if ((s.state as any).phase === 'dbl') break;
    }
    const st: any = s.state;
    expect(st.landlord).toBe(robber);
    expect(st.hand[robber].length).toBe(33);
    expect(st.hand.filter((h: number[], i: number) => i !== robber).map((h: number[]) => h.length)).toEqual([25, 25, 25]);
  });
});

describe('明牌：挪到叫地主之前单独问一次', () => {
  it('发完牌先问明牌，三问之后才轮到叫分', () => {
    const s = new Session(doudizhu3, { seed: 9101, seats: 3, opts: {} });
    const seq: string[] = [];
    while (s.ask) {
      const a = s.ask;
      if (a.t === 'show' || a.t === 'bid') seq.push(a.t);
      if (a.t === 'show') s.answer(0);
      else if (a.t === 'bid') s.answer(3);
      else s.answer(doudizhu3.ai(s.state, a));
      if ((s.state as any).phase === 'dbl') break;
    }
    // 前 3 条是明牌，之后才轮到叫分（第一家叫 3 分就直接收，所以叫分只出现 1 条）
    expect(seq.slice(0, 4)).toEqual(['show', 'show', 'show', 'bid']);
    expect(seq.indexOf('bid')).toBeGreaterThan(seq.lastIndexOf('show'));
  });

  it('明牌的人在叫分阶段就把牌亮出来，不明牌的人不亮', () => {
    const s = new Session(doudizhu3, { seed: 9102, seats: 3, opts: {} });
    let mingSeat = -1;
    while (s.ask) {
      const a = s.ask;
      if (a.t === 'show') {
        if (mingSeat < 0) {
          mingSeat = a.seat;
          s.answer(1);
        } else s.answer(0);
      } else if (a.t === 'bid') {
        // 叫分阶段就能看到有人亮牌（shown 里那一家的手牌非 null）
        const v: any = doudizhu3.view(s.state, 1);
        if (mingSeat >= 0) {
          expect(v.shown).not.toBeNull();
          expect(Array.isArray(v.shown[mingSeat])).toBe(true);
        }
        s.answer(3);
      } else s.answer(doudizhu3.ai(s.state, a));
      if ((s.state as any).phase === 'dbl') break;
    }
    expect(mingSeat).toBeGreaterThanOrEqual(0);
  });
});

/* 明牌是拿「牌被看光」换「自己那份翻倍」，对手 AI 必须真用上这份信息，
 *  否则明牌就是白拿一倍。这两条钉住新逻辑的两个分支：
 *  ① 上家明牌、他剩一张、我手里只有 2 —— 算得出他接不住，就该甩 2 抢回牌权；
 *  ② 同一局面没人明牌 —— 回到原来「不越级跟小牌」，宁可过。 */
describe('明牌信息 AI 用得上', () => {
  // 牌编码 3..15（2 记作 15）、小王 16、大王 17；rank[id] 才是点数
  const rig = (ming: number) => {
    const s = doudizhu3.create({ seed: 7, seats: 3, opts: {} } as any);
    const st: any = (s as any).state;
    const ids = (want: number, n: number, skip = 0): number[] => {
      const all: number[] = [];
      for (let i = 0; i < st.rank.length; i++) if (st.rank[i] === want) all.push(i);
      return all.slice(skip, skip + n);
    };
    const threes = ids(3, 2);
    st.landlord = 1;
    st.hand[0] = [];
    st.hand[1] = ids(9, 1); // 上家手里只剩一张 9：他只要能压我一轮，下一手就走完
    st.hand[2] = [...ids(15, 1), threes[0]]; // 我手里一张 2 + 一张 3（3 压不住 3）
    st.ming = [0, ming, 0];
    st.last = { seat: 1, cards: [threes[1]], pat: detect([3])! };
    st.turn = 2;
    return st;
  };
  it('上家明牌且他接不住：AI 甩 2 抢牌权，不留在手里看着自己输', () => {
    const st = rig(1);
    const mv = doudizhu3.ai(st, { t: 'play', seat: 2, d: {} } as any) as number[];
    expect(mv.map((c) => st.rank[c])).toEqual([15]);
  });
  it('没人明牌时同一局面仍然「不拿 2 去顶 3」', () => {
    const st = rig(0);
    const mv = doudizhu3.ai(st, { t: 'play', seat: 2, d: {} } as any) as number[];
    expect(mv).toEqual([]);
  });
});

/* 有人明牌说明他那手牌硬到敢亮出来，电脑再跟他顶底分只是替他抬倍数。
 *  这两条钉住：同一个手牌，有人明牌时最多叫 2 分，没人明牌时照常叫 3 分。 */
describe('明牌会压住别人的叫分', () => {
  const rig = (mingOthers: number) => {
    const s = doudizhu3.create({ seed: 11, seats: 3, opts: {} } as any);
    const st: any = (s as any).state;
    const ids = (want: number[], n: number): number[] => {
      const out: number[] = [];
      for (let i = 0; i < st.rank.length && out.length < n; i++) if (want.includes(st.rank[i])) out.push(i);
      return out;
    };
    // 王 4 + 小王 3 + 两张 2 各 2 → 牌力 11 分，够叫 3 分
    st.hand[1] = ids([17, 16, 15, 15], 4);
    st.ming = [mingOthers, 0, 0];
    st.bid = 0;
    return st;
  };
  it('别人明牌时电脑最多叫 2 分', () => {
    expect(doudizhu3.ai(rig(1), { t: 'bid', seat: 1, d: { high: 0 } } as any)).toBe(2);
  });
  it('没人明牌时同样的牌照常叫 3 分', () => {
    expect(doudizhu3.ai(rig(0), { t: 'bid', seat: 1, d: { high: 0 } } as any)).toBe(3);
  });
});

describe('斗地主·两张一样的王', () => {
  it('双小王 / 双大王都当对子（玩家定的规矩），王炸只认一小一大或四张王', () => {
    expect(detect([16, 16])?.k).toBe('pair');
    expect(detect([17, 17])?.k).toBe('pair');
    expect(detect([16, 17])?.k).toBe('rocket');
    expect(detect([16, 16, 17, 17])?.k).toBe('rocket');
  });
});
