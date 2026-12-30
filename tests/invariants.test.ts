import { describe, expect, test } from 'vitest';
import { Session } from '../src/core/session';
import { mahjong } from '../src/games/mahjong/engine';
import { doudizhu3, doudizhu4 } from '../src/games/doudizhu/engine';
import { junqi } from '../src/games/junqi/engine';
import { xiangqi } from '../src/games/xiangqi/engine';

/* 五款玩法的「守恒 / 单调」不变量巡检：
 * 自动对局一路打到底，每一步都查牌数和棋子数有没丢、有多、有复活。
 * 这类错不会让界面报错，只会在某一局里悄悄少一张牌、多一个子。 */
const bad: Record<string, { n: number; info: any }> = {};
const note = (k: string, info?: any) => {
  const b = (bad[k] ||= { n: 0, info });
  b.n++;
};

function run(def: any, seats: number, seed: number, step: (st: any) => void) {
  const s: any = new Session(def, { seed, seats, opts: {} } as any);
  for (let i = 0; i < 20000; i++) {
    const a = s.ask;
    const st = s.state;
    if (!a) {
      if (st.phase === 'over') return;
      continue;
    }
    step(st);
    s.answer(def.ai(st, a));
  }
}

describe('不变量巡检', () => {
  test('麻将 108 张张张都在、手牌不超 14', () => {
    for (let g = 0; g < 120; g++) {
      run(mahjong, 4, 41000 + g, (st) => {
        const tiles =
          st.hands.reduce((x: number, h: number[]) => x + h.length, 0) +
          st.melds.reduce(
            (x: number, ms: any[]) => x + ms.reduce((y: number, m: any) => y + (m.t === 'peng' ? 3 : 4), 0),
            0,
          ) +
          st.wall.length +
          st.discards.reduce((x: number, d: number[]) => x + d.length, 0);
        if (tiles !== 108) note('mj-tiles', { phase: st.phase, tiles });
        for (const h of st.hands) if (h.length > 14) note('mj-hand>14', { n: h.length });
      });
    }
    expect(Object.keys(bad).filter((k) => k.startsWith('mj')), JSON.stringify(bad)).toEqual([]);
  }, 240000);

  test('斗地主 54 / 108 张守恒', () => {
    for (const [def, decks, seats] of [
      [doudizhu3, 1, 3],
      [doudizhu4, 2, 4],
    ] as any[]) {
      const total = 54 * decks;
      for (let g = 0; g < 80; g++) {
        run(def, seats, 51000 + g, (st) => {
          const held = st.hand.reduce((x: number, h: number[]) => x + h.length, 0);
          const played = (st.used || []).reduce((x: number, u: number) => x + u, 0);
          /* 地主定了之后底牌并进地主手牌，bottom 只留一份给界面显示，不能再加一遍 */
          const counted = st.landlord >= 0 ? held + played : held + st.bottom.length + played;
          if (counted !== total)
            note(`ddz-tiles-${seats}`, { phase: st.phase, held, played, bottom: st.bottom.length });
        });
      }
    }
    expect(Object.keys(bad).filter((k) => k.startsWith('ddz')), JSON.stringify(bad)).toEqual([]);
  }, 240000);

  test('军棋存活 + 阵亡 = 50', () => {
    for (let g = 0; g < 80; g++) {
      run(junqi, 2, 61000 + g, (st) => {
        /* 布阵是一方一方建的：子数还没到 50 的那几步不算 */
        if (st.pieces.length !== 50) return;
        const alive = st.pieces.filter((p: any) => !p.dead).length;
        if (alive + st.dead.length !== 50) note('jq-count', { alive, dead: st.dead.length });
      });
    }
    expect(Object.keys(bad).filter((k) => k.startsWith('jq-count')), JSON.stringify(bad)).toEqual([]);
  }, 240000);

  test('象棋棋子只减不增、将帅不超 2', () => {
    for (let g = 0; g < 20; g++) {
      let prev = 32;
      run(xiangqi, 2, 71000 + g, (st) => {
        const n = st.board.filter((x: number) => x !== 0).length;
        if (n > prev) note('xq-piece-grow', { n, prev });
        const kings = st.board.filter((x: number) => x === 1 || x === 9).length;
        if (kings > 2) note('xq-kings', { kings });
        prev = n;
      });
    }
    expect(Object.keys(bad).filter((k) => k.startsWith('xq')), JSON.stringify(bad)).toEqual([]);
  }, 240000);
});
