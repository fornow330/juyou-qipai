import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/session';
import { doudizhu3, doudizhu4 } from '../src/games/doudizhu/engine';
import { junqi, PIECES } from '../src/games/junqi/engine';
import { mahjong } from '../src/games/mahjong/engine';
import { xiangqi } from '../src/games/xiangqi/engine';

/** 乱答压测：0 号座位专发非法/重复/越界的答案，引擎也不能崩、不能把牌数搞乱 */

const mjTotal = (st: any) =>
  st.hands.reduce((a: number, h: number[]) => a + h.length, 0) +
  st.discards.reduce((a: number, d: number[]) => a + d.length, 0) +
  st.wall.length +
  st.melds.reduce(
    (a: number, ms: any[]) => a + ms.reduce((x: number, m: any) => x + (m.t === 'peng' ? 3 : 4), 0),
    0,
  );

describe('乱答不至于把局面弄坏', () => {
  it('斗地主：重复牌号、别人的牌、越界牌都进不去', () => {
    for (const [def, seats, total] of [
      [doudizhu3, 3, 54],
      [doudizhu4, 4, 108],
    ] as const) {
      for (let g = 0; g < 8; g++) {
        const s = new Session(def, { seed: 900 + g * 31, seats, opts: { decks: seats === 4 ? 2 : 1 } });
        let n = 0;
        while (s.ask && n++ < 2000) {
          const a = s.ask;
          if (a.seat === 0 && n % 2 === 0) {
            const h = s.state.hand[0];
            const junk = [
              [999],
              [h[0] && h[0], h[0]],
              [],
              [h[h.length - 1], 0],
            ][n % 4];
            s.answer(a.t === 'bid' ? -1 : junk);
          } else s.answer(def.ai(s.state, { t: a.t, seat: a.seat, d: a.d }));
          const ids = s.state.hand.flat();
          if (s.state.phase === 'bid') ids.push(...s.state.bottom);
          expect(new Set(ids).size).toBe(ids.length);
          expect(ids.length).toBeLessThanOrEqual(total);
        }
      }
    }
  }, 60000);

  it('麻将：乱答换三张/定缺/出牌，108 张始终等于 108', () => {
    for (let g = 0; g < 8; g++) {
      const s = new Session(mahjong, { seed: 3000 + g * 37, seats: 4, opts: {} });
      let n = 0;
      while (s.ask && n++ < 2000) {
        const a = s.ask;
        if (a.seat === 0 && n % 2 === 0) {
          s.answer(
            a.t === 'swap'
              ? [0, 0, 1]
              : a.t === 'que'
                ? 9
                : a.t === 'turn'
                  ? { a: 'discard', t: 99 }
                  : { a: 'peng' },
          );
        } else s.answer(mahjong.ai(s.state, s.ask));
        if (s.state.phase !== 'swap') expect(mjTotal(s.state)).toBe(108);
        for (const h of s.state.hands) expect(h.length).toBeLessThanOrEqual(14);
      }
    }
  }, 60000);

  it('军棋：乱布阵/乱走子不会出现一格两子或子数超出', () => {
    for (let g = 0; g < 6; g++) {
      const s = new Session(junqi, { seed: 500 + g * 19, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 2000) {
        const a = s.ask;
        if (a.seat === 0 && n % 3 === 0) {
          if (a.t === 'setup') s.answer(PIECES.slice(0, 18).map((t, i) => ({ c: i, t })));
          else s.answer([59, 0]);
        } else s.answer(junqi.ai(s.state, { t: a.t, seat: a.seat, d: a.d }));
        const alive = s.state.pieces.filter((p: any) => !p.dead);
        expect(alive.length).toBeLessThanOrEqual(50);
        expect(new Set(alive.map((p: any) => p.c)).size).toBe(alive.length);
      }
    }
  }, 60000);

  it('象棋：乱走子不会多出棋子或将帅', () => {
    for (let g = 0; g < 6; g++) {
      const s = new Session(xiangqi, { seed: 700 + g * 23, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 2000) {
        const a = s.ask;
        if (a.seat === 0 && n % 2 === 0) s.answer([89, 0]);
        else s.answer(xiangqi.ai(s.state, { t: a.t, seat: a.seat, d: a.d }));
        expect(s.state.board.filter((x: number) => x !== 0).length).toBeLessThanOrEqual(32);
        expect(s.state.board.filter((x: number) => x === 1).length).toBeLessThanOrEqual(2);
      }
    }
  }, 60000);
});

describe('重连重放（五款）', () => {
  // 房主把种子+回答日志发给客人，客人重放一遍必须回到同一个局面，
  // 否则重连回来的人看到的就变成另一局棋了
  it('同种子同日志重放出来的局面一致', () => {
    const cfgs: any[] = [
      [doudizhu3, 3, { decks: 1 }],
      [doudizhu4, 4, { decks: 2 }],
      [junqi, 2, {}],
      [xiangqi, 2, {}],
      [mahjong, 4, {}],
    ];
    for (const [def, seats, opts] of cfgs) {
      for (const seed of [11, 2024]) {
        const s: any = new Session(def, { seed, seats, opts });
        for (let i = 0; i < 80; i++) {
          const a = s.ask;
          if (!a) break;
          s.answer(def.ai(s.state, a));
        }
        const r: any = Session.replay(def, { seed, seats, opts }, s.log);
        expect(JSON.stringify(r.state)).toBe(JSON.stringify(s.state));
        expect(r.ask ? r.ask.qid : -1).toBe(s.ask ? s.ask.qid : -1);
      }
    }
  }, 30000);
});
