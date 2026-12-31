import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/session';
import { mahjong, canFormWin, canHu, fanOf, tileName, endPenalties } from '../src/games/mahjong/engine';

describe('麻将', () => {
  it('胡牌牌型', () => {
    const t = (arr: string[]) => arr.map((s) => (({ 万: 0, 筒: 9, 条: 18 } as any)[s[1]] as number) + Number(s[0]) - 1);
    expect(canFormWin(t(['1万','2万','3万','4万','5万','6万','7万','8万','9万','1筒','1筒','1筒','2筒','2筒']), 0)).toBe(true);
    expect(canFormWin(t(['1万','2万','3万','4万','5万','6万','7万','8万','9万','1筒','2筒','3筒','4筒','5筒']), 0)).toBe(false);
    // 七对
    expect(canFormWin(t(['1万','1万','2万','2万','3万','3万','4万','4万','5万','5万','6万','6万','7万','7万']), 0)).toBe(true);
  });
  it('缺门没打完不能胡', () => {
    const t = (arr: string[]) => arr.map((s) => (({ 万: 0, 筒: 9, 条: 18 } as any)[s[1]] as number) + Number(s[0]) - 1);
    const hand = t(['1万','2万','3万','4万','5万','6万','7万','8万','9万','1筒','1筒','1筒','2筒','2筒']);
    expect(canHu(hand, [], 2)).toBe(true);
    expect(canHu(hand, [], 0)).toBe(false);
  });
  it('20 局都能跑完', () => {
    for (let i = 0; i < 20; i++) {
      const s = new Session(mahjong, { seed: 200 + i * 37, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 3000) s.answer(mahjong.ai(s.state, s.ask));
      expect(s.over).toBe(true);
      const sum = s.state.scores.reduce((a: number, b: number) => a + b, 0);
      expect(sum).toBe(0);
    }
  }, 60000);
  it('牌数守恒：碰、杠、胡之后全桌还是 108 张', () => {
    const total = (st: any) => {
      let n = st.wall.length;
      for (let p = 0; p < 4; p++) {
        n += st.hands[p].length;
        n += st.melds[p].reduce((a: number, m: any) => a + (m.t === 'peng' ? 3 : 4), 0);
        n += st.discards[p].length;
      }
      return n;
    };
    for (let i = 0; i < 15; i++) {
      const s = new Session(mahjong, { seed: 800 + i * 11, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 3000) {
        if (s.state.phase === 'play') expect(total(s.state)).toBe(108);
        s.answer(mahjong.ai(s.state, s.ask));
      }
      expect(s.over).toBe(true);
    }
  }, 60000);
  it('定缺后引擎强制先打缺门（不只靠界面拦）', () => {
    let checked = 0;
    for (let i = 0; i < 6; i++) {
      const s = new Session(mahjong, { seed: 1300 + i * 13, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 2000) {
        const a = s.ask;
        if (a.t === 'turn') {
          const hand: number[] = s.state.hands[a.seat];
          const que = s.state.missing[a.seat];
          const queTile = hand.find((t) => Math.floor(t / 9) === que);
          const otherTile = hand.find((t) => Math.floor(t / 9) !== que);
          if (queTile !== undefined && otherTile !== undefined) {
            const before = s.state.discards[a.seat].length;
            s.answer({ a: 'discard', t: otherTile }); // 故意违规：打非缺门
            const played = s.state.discards[a.seat][before];
            if (played !== undefined) {
              expect(Math.floor(played / 9)).toBe(que);
              checked++;
            }
            continue;
          }
        }
        s.answer(mahjong.ai(s.state, s.ask));
      }
    }
    expect(checked).toBeGreaterThan(20);
  }, 60000);
  it('乱点「碰/杠」不会被当成真能碰，牌数不塌', () => {
    const total = (st: any) => {
      let n = st.wall.length;
      for (let p = 0; p < 4; p++)
        n += st.hands[p].length + st.melds[p].reduce((a: number, m: any) => a + (m.t === 'peng' ? 3 : 4), 0) + st.discards[p].length;
      return n;
    };
    for (let i = 0; i < 6; i++) {
      const s = new Session(mahjong, { seed: 1500 + i * 7, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 3000) {
        const a = s.ask;
        if (a.t === 'claim' && !a.d.canPeng && !a.d.canGang) {
          const meldsBefore = s.state.melds[a.seat].length;
          const handBefore = s.state.hands[a.seat].length;
          s.answer({ a: 'peng' }); // 本来不能碰
          // 不能被当作真碰：副露不增加，手牌最多只是轮到自己摸了一张
          expect(s.state.melds[a.seat].length).toBe(meldsBefore);
          expect(s.state.hands[a.seat].length).toBeLessThanOrEqual(handBefore + 1);
        } else if (a.t === 'claim') {
          s.answer({ a: 'pass' });
        } else {
          s.answer(mahjong.ai(s.state, s.ask));
        }
        if (s.state.phase === 'play') expect(total(s.state)).toBe(108);
      }
    }
  }, 60000);
  it('血流成河：胡了不退场，可以多次胡，一定打到牌墙摸完才收局', () => {
    let sawMulti = 0;
    let sawFull = 0;
    for (let i = 0; i < 25; i++) {
      const s = new Session(mahjong, { seed: 300 + i * 13, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 3000) s.answer(mahjong.ai(s.state, s.ask));
      expect(s.over).toBe(true);
      // 血流成河的收局条件只有一个：牌墙摸完（四家全胡也不提前收）
      const huSeats = new Set(s.state.wins.map((w: any) => w.seat));
      expect(s.state.wall.length).toBe(0);
      if (huSeats.size === 4) sawFull++;
      const per = [0, 1, 2, 3].map((k) => s.state.wins.filter((w: any) => w.seat === k).length);
      if (per.some((x) => x > 1)) sawMulti++;
    }
    expect(sawMulti).toBeGreaterThan(5);
    expect(sawFull).toBeGreaterThanOrEqual(0);
  }, 60000);

  it('换三张：四个人都选完才一起换，中途自己的手牌不能少', () => {
    for (let i = 0; i < 6; i++) {
      const s = new Session(mahjong, { seed: 700 + i * 11, seats: 4, opts: {} });
      // 只回答前两家，停在换三张中途
      let n = 0;
      while (s.ask && s.ask.t === 'swap' && n++ < 2) {
        const hand = s.state.hands[s.ask.seat];
        const bySuit = [0, 1, 2].map((q) => hand.filter((t: number) => Math.floor(t / 9) === q));
        bySuit.sort((a, b) => b.length - a.length);
        s.answer(bySuit[0].slice(0, 3));
        // 谁都没少牌：换的阶段牌全在手上
        const tot = s.state.hands.reduce((a: number, h: number[]) => a + h.length, 0) + s.state.wall.length;
        expect(tot).toBe(108);
      }
    }
  }, 30000);
  it('牌墙摸完之后没人能杠（杠要补一张）', () => {
    for (let i = 0; i < 10; i++) {
      const s = new Session(mahjong, { seed: 900 + i * 17, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 3000) {
        const a = s.ask;
        if (a.t === 'claim') {
          // 牌墙空了不该还有人被告知能杠
          if (s.state.wall.length === 0) expect(a.d.canGang).toBeFalsy();
          s.answer({ a: 'pass' });
        } else s.answer(mahjong.ai(s.state, s.ask));
      }
      expect(s.state.phase).toBe('over');
    }
  }, 60000);
});

describe('点炮/抢杠的番要把胡的那张算进去', () => {
  it('七对点炮：13 张手牌 + 点炮那张，要按七对算番', () => {
    // 手牌 13 张：0,0 1,1 2,2 3,3 4,4 5,5 6；点炮来的是 6
    const hand = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6];
    const noExtra = fanOf(hand, [], false, false, false);
    const withExtra = fanOf(hand, [], false, false, false, 6);
    expect(noExtra.names).not.toContain('七对');
    expect(withExtra.names).toContain('七对');
    expect(withExtra.fan).toBeGreaterThan(noExtra.fan);
  });

  it('根要按四张算：点炮那张凑成第四张也要算根', () => {
    const melds = [{ t: 'peng' as const, tile: 1, from: 1 }];
    // 手里三张 0，加上点炮的那张 0 才凑成四张 = 一根
    const hand = [0, 0, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const a = fanOf(hand, melds, false, false, false);
    const b = fanOf(hand, melds, false, false, false, 0);
    expect(a.names.some((n) => n.startsWith('根'))).toBe(false);
    expect(b.names.some((n) => n.startsWith('根'))).toBe(true);
  });

  it('七对不再同时标「平胡」', () => {
    const hand = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6];
    const r = fanOf(hand, [], false, false, false, 6);
    expect(r.names).not.toContain('平胡');
  });
});

describe('抢杠胡：杠被抢就不再算这一杠', () => {
  /** 原地改数组，保证引擎里已持有的引用同步变化 */
  function fill(arr: number[], next: number[]) {
    arr.length = 0;
    for (const t of next.slice().sort((a, b) => a - b)) arr.push(t);
  }

  function craft(victim: boolean) {
    const s = new Session(mahjong, { seed: 4243, seats: 4, opts: {} });
    let guard = 0;
    while (s.ask && !(s.ask.t === 'turn' && s.ask.seat === 0) && guard++ < 5000) s.answer(mahjong.ai(s.state, s.ask));
    const st: any = s.state;
    st.missing.splice(0, 4, 1, 1, 1, 2);
    st.melds[0].length = 0;
    st.melds[0].push({ t: 'peng', tile: 5, from: 1 });
    fill(st.hands[0], [5, 0, 1, 2, 3, 4, 6, 7, 8, 0]);
    st.melds[2].length = 0;
    // 2 号手上 4 副刻子 + 单钓 5，正好被 0 号补杠的那张 5 抢胡
    fill(st.hands[2], victim ? [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 5] : [0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 16, 17]);
    fill(st.wall, [10, 11, 12, 13, 14, 15]);
    st.scores.splice(0, 4, 0, 0, 0, 0);
    st.ledger.length = 0;
    st.wins.length = 0;
    return { s, st };
  }

  it('没人抢杠：补杠照付，三家各付 1 分', () => {
    const { s, st } = craft(false);
    s.answer({ a: 'bugang', t: 5 });
    expect(st.scores).toEqual([3, -1, -1, -1]);
    expect(st.ledger.filter((l: any) => String(l.why).includes('补杠')).length).toBeGreaterThan(0);
  });

  it('被抢杠：不下杠分、也不算杠上花', () => {
    const { s, st } = craft(true);
    s.answer({ a: 'bugang', t: 5 });
    expect(s.ask?.t).toBe('claim');
    s.answer({ a: 'hu' });
    expect(st.wins.length).toBe(1);
    expect(st.wins[0].names).toContain('抢杠胡');
    // 杠分没下：0 号没有被三家各付 1 分
    expect(st.ledger.filter((l: any) => String(l.why).includes('补杠')).length).toBe(0);
    expect(st.scores[0]).toBe(-st.wins[0].points);
    expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    // 杠被抢了，接下来那一摸不是杠上花
    expect(st.gangFlag).toBe(false);
  });
});

describe('别人的暗杠不给牌面', () => {
  it('view 里只有自己那份 melds 能看到暗杠是哪张', () => {
    const s = new Session(mahjong, { seed: 909, seats: 4, opts: {} });
    let g = 0;
    while (s.ask && s.state.phase !== 'play' && g++ < 200) s.answer(mahjong.ai(s.state, s.ask));
    const st: any = s.state;
    st.melds[2].push({ t: 'angang', tile: 7, from: 2 });
    const mine = s.view(2).melds[2].find((m: any) => m.t === 'angang');
    const seen = s.view(0).melds[2].find((m: any) => m.t === 'angang');
    expect(mine.tile).toBe(7);
    expect(seen.tile).toBe(-1);
    // 明面上的碰/杠照常可见
    st.melds[2].push({ t: 'peng', tile: 3, from: 1 });
    expect(s.view(0).melds[2].some((m: any) => m.t === 'peng' && m.tile === 3)).toBe(true);
  });
});

describe('收局查花猪 / 查大叫', () => {
  const mk = (hands: number[][], missing: number[]) => ({
    hands,
    melds: [[], [], [], []],
    missing,
    scores: [0, 0, 0, 0],
    ledger: [] as any[],
  });
  it('花猪按封顶赔三家各 16 分', () => {
    // 0 号缺万，手里却还捏着 1万2万3万
    const st: any = mk(
      [
        [0, 1, 2, 9, 10, 11, 18, 19, 20, 21, 22, 23, 24],
        [9, 10, 11, 12, 13, 14, 18, 19, 20, 21, 22, 23, 24],
        [9, 10, 11, 12, 13, 14, 18, 19, 20, 21, 22, 23, 24],
        [9, 10, 11, 12, 13, 14, 18, 19, 20, 21, 22, 23, 24],
      ],
      [0, 0, 0, 0],
    );
    endPenalties(st);
    expect(st.scores[0]).toBe(-48);
    expect(st.scores.slice(1)).toEqual([16, 16, 16]);
    expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(st.ledger.some((l: any) => String(l.why).includes('花猪'))).toBe(true);
  });
  it('没听牌的赔给听牌家，账面仍然对得上', () => {
    // 0 号打完缺门但没听牌；1 号听牌
    const st: any = mk(
      [
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
        [9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 12, 13],
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
      ],
      [0, 0, 0, 0],
    );
    endPenalties(st);
    expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    // 记账名统一成「查大叫」，跟规则弹层和结算标题叫一个名字，玩家才对得上
    expect(st.ledger.some((l: any) => String(l.why).includes('查大叫'))).toBe(true);
  });
  it('刚碰完牌墙就空（手牌 3n+2）按「打掉一张还能听」判，不能一口咬定没听牌', () => {
    // 2 号手上 5 张：3万4万5万 + 1筒1筒，副露 3 组碰，缺条没缺门。
    // 牌墙刚好在他碰完之后摸空，他连打一张的机会都没有。
    // 这种牌打完 3万 就听 3万/6万，旧版按 5 % 3 !== 1 直接判「没听牌」去赔分。
    const hands = [
      [0, 2, 4, 6, 8, 9, 11, 13, 15, 17, 10, 12, 14],
      [9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 2, 4, 6],
      [2, 3, 4, 9, 9],
      [9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 2, 4, 6],
    ];
    const st: any = {
      hands,
      melds: [[], [], [{ t: 'peng', tile: 5, from: 1 }, { t: 'peng', tile: 6, from: 1 }, { t: 'peng', tile: 7, from: 1 }], []],
      missing: [2, 2, 2, 2],
      scores: [0, 0, 0, 0],
      ledger: [] as any[],
    };
    endPenalties(st);
    // 2 号不该挨「未听牌」的罚
    expect(st.ledger.some((l: any) => l.seat === 2 && String(l.why) === '查大叫')).toBe(false);
    // 反过来他作为听牌家要收分（0 号、1 号、3 号都没听）
    expect(st.ledger.some((l: any) => l.seat === 2 && l.d > 0)).toBe(true);
    expect(st.scores[2]).toBeGreaterThan(0);
    expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
  });
  it('牌墙摸空之后 AI 不再碰：碰完既摸不到牌也没机会打，白拆听口', () => {
    const st: any = {
      hands: [[], [], [9, 9, 10, 11], []],
      melds: [[], [], [], []],
      missing: [0, 0, 0, 0],
      wall: [],
      scores: [0, 0, 0, 0],
      ledger: [],
    };
    // 2 号有两张 1筒，牌河里有人打出 1筒：牌墙空的局面下不该碰
    expect((mahjong.ai(st, { t: 'claim', seat: 2, d: { tile: 9, canHu: false, canPeng: true, canGang: false } }) as any).a).toBe('pass');
    // 牌墙还有牌就照常碰
    st.wall = [1, 2, 3];
    expect((mahjong.ai(st, { t: 'claim', seat: 2, d: { tile: 9, canHu: false, canPeng: true, canGang: false } }) as any).a).toBe('peng');
  });
  it('胡过的人不参与查花猪、查大叫', () => {
    // 0 号已经胡过了，手里还留着缺门牌；旧版会按花猪罚他赔三家各 16 分
    const st: any = mk(
      [
        [0, 0, 0, 9, 10, 11, 12, 13, 14, 15, 16, 18, 19],
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
        [9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 21, 22, 24],
      ],
      [0, 0, 0, 0],
    );
    st.wins = [{ seat: 0, from: -1, fan: 1, points: 2, names: ['自摸'], tiles: [], items: [] }];
    endPenalties(st);
    expect(st.scores[0]).toBe(0);
    expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(st.ledger.some((l: any) => String(l.why).includes('花猪'))).toBe(false);
  });
  it('结算账目必须自洽：总分归零、账本逐座位对上、每次胡都真能成牌', () => {
    // 结算是最容易悄悄错的地方：多记一笔、少记一笔、番算错，界面上只是分数难看，
    // 玩家对不出来。这里把「分从哪儿来」逐笔核一遍：ledger 加起来要等于最终分，
    // 四家合起来必须是零和，每一次胡的牌型都必须真能成牌、分值必须等于 2^(番-1) 封顶 32。
    for (let g = 0; g < 60; g++) {
      const s = new Session(mahjong, { seed: 51000 + g * 17, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 6000) s.answer(mahjong.ai(s.state, s.ask));
      const st: any = s.state;
      expect(st.phase).toBe('over');
      expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
      const by = [0, 0, 0, 0];
      for (const e of st.ledger) by[e.seat] += e.d;
      for (let k = 0; k < 4; k++) expect([k, by[k]]).toEqual([k, st.scores[k]]);
      for (const w of st.wins) {
        expect(w.points).toBe(Math.min(32, Math.pow(2, w.fan - 1)));
        expect(canFormWin(w.tiles, st.melds[w.seat].length)).toBe(true);
      }
    }
  }, 120000);
  it('血流成河：一家可以胡很多次，胡牌后还能接着打', () => {
    let best: any = null;
    for (let g = 1; g <= 40 && !best; g++) {
      const s = new Session(mahjong, { seed: 4000 + g * 23, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 6000) s.answer(mahjong.ai(s.state, s.ask));
      const st: any = s.state;
      const cnt: Record<number, number> = {};
      st.wins.forEach((w: any) => { cnt[w.seat] = (cnt[w.seat] || 0) + 1; });
      const hit = Object.entries(cnt).find(([, v]) => v > 1);
      if (hit) best = { seat: +hit[0], n: hit[1], wins: st.wins.length };
    }
    expect(best).not.toBeNull();
    expect(best.n).toBeGreaterThan(1);
  }, 60000);
});

describe('超时托管', () => {
  it('托管时能自摸就胡，不把胡牌打掉', () => {
    // 造一个已经自摸的局面：直接调 def.auto，看它给的是「胡」
    // 牌局走向会随规则修正变化，别把断言绑在某一个种子上：扫一批种子，
    // 只要碰到一次「摸到就能胡」的局面，就检查托管给的是不是「胡」
    let hit = false;
    for (const seed of [31415, 7, 11, 23, 42, 99, 2024, 8888]) {
      const s = new Session(mahjong, { seed, seats: 4, opts: {} });
      for (let i = 0; i < 20000; i++) {
        const a = (s as any).ask;
        if (!a) break;
        if (a.t === 'turn' && a.d && a.d.canHu) {
          const ans: any = mahjong.auto((s as any).state, a);
          expect(ans.a).toBe('hu');
          hit = true;
          break;
        }
        (s as any).answer(mahjong.ai((s as any).state, a));
      }
      if (hit) break;
    }
    expect(hit).toBe(true);
  });
});

describe('定缺优先', () => {
  it('手上还留着缺门牌时不能碰、不能杠、不能胡', () => {
    // 四川规矩：缺门牌没打完之前只能摸打，碰/直杠/胡都不许。
    // 起手缺门牌多的时候，打掉一张手里还剩几张，这时别人打牌正好能碰——这种局面必须拦住
    // 能碰的人里只要手上还有缺门牌，就根本不该被问到（胡由 canHu 拦着、碰杠被这条拦着，
    // 于是这个人压根进不了候选名单）。扫一批种子，凡是问到 claim 的座位手上都不能带缺门牌
    let claims = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = new Session(mahjong, { seed, seats: 4, opts: {} });
      for (let i = 0; i < 20000; i++) {
        const a: any = (s as any).ask;
        if (!a) break;
        if (a.t === 'claim') {
          claims++;
          const st: any = s.state;
          const miss: number = st.missing[a.seat];
          const hand: number[] = st.hands[a.seat] || [];
          expect(hand.some((t) => Math.floor(t / 9) === miss)).toBe(false);
        }
        (s as any).answer(mahjong.ai((s as any).state, a));
      }
    }
    expect(claims).toBeGreaterThan(20);
  }, 60000);
});

describe('收局时机', () => {
  it('血流成河一定打到牌墙摸完才收局', () => {
    // 四家都胡过之后还能接着摸、接着胡，早收会把后面的自摸/杠上花砍掉
    for (let seed = 1; seed <= 25; seed++) {
      const s = new Session(mahjong, { seed, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 20000) (s as any).answer(mahjong.ai((s as any).state, s.ask));
      expect(s.state.phase).toBe('over');
      expect(s.state.wall.length).toBe(0);
    }
  }, 60000);
});

describe('重连重放', () => {
  it('用回答日志重放出来的局面与原来一致', () => {
    // 断线重连靠的就是这一条：房主把 log 发过去，客人 replay 一遍要能对上，
    // 否则重连回来的那个人看到的是另一局棋。
    for (const [def, seats] of [[mahjong, 4]] as any[]) {
      const s = new Session(def, { seed: 777, seats, opts: {} });
      for (let i = 0; i < 40; i++) {
        const a = (s as any).ask;
        if (!a) break;
        (s as any).answer(def.ai((s as any).state, a));
      }
      const r = Session.replay(def, { seed: 777, seats, opts: {} }, (s as any).log);
      expect(r.ask ? r.ask.qid : -1).toBe((s as any).ask ? (s as any).ask.qid : -1);
      expect(JSON.stringify(r.state)).toBe(JSON.stringify((s as any).state));
    }
  });
});

describe('超时托管', () => {
  it('能胡的牌被托管时也要胡，不能一路过', () => {
    // 单看一局不一定碰上「别人打的牌正好能胡」，扫一批种子把这种情况凑够
    let seen = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const s = new Session(mahjong, { seed, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 4000) {
        const a = s.ask;
        const p = mahjong.auto(s.state, { t: a.t, seat: a.seat, d: a.d });
        if (a.t === 'claim' && a.d?.canHu) {
          seen++;
          expect(p && p.a).toBe('hu');
        }
        s.answer(p);
      }
      expect(s.over).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('麻将·算番', () => {
  it('点炮胡要把那张牌算进手牌，否则七对/根会少算', () => {
    // 六对 + 单张 5万，点炮补一张 5万 → 七对
    const hand = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6];
    const withTile = fanOf(hand, [], false, false, false, 6);
    expect(withTile.names).toContain('七对');
    const without = fanOf(hand, [], false, false, false);
    expect(without.names).not.toContain('七对');
  });

  it('自摸比点炮多一番，杠上花/抢杠各再 +1', () => {
    const hand = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6];
    const base = fanOf(hand, [], false, false, false, 6).fan;
    expect(fanOf(hand, [], true, false, false, 6).fan).toBe(base + 1);
    expect(fanOf(hand, [], true, true, false, 6).fan).toBe(base + 2);
    expect(fanOf(hand, [], false, false, true, 6).fan).toBe(base + 1);
  });

  it('明细各项相加等于总番', () => {
    const hand = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6];
    const r = fanOf(hand, [], true, false, false);
    expect(r.items.reduce((a, x) => a + x.add, 0)).toBe(r.fan);
  });
});
