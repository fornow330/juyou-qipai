import { Session } from '/home/user/Doubao/chats/38460898466700802/qipai/src/core/session';
import { mahjong } from '/home/user/Doubao/chats/38460898466700802/qipai/src/games/mahjong/engine';
import { doudizhu3, doudizhu4 } from '/home/user/Doubao/chats/38460898466700802/qipai/src/games/doudizhu/engine';
import { junqi } from '/home/user/Doubao/chats/38460898466700802/qipai/src/games/junqi/engine';
import { xiangqi } from '/home/user/Doubao/chats/38460898466700802/qipai/src/games/xiangqi/engine';

const bad: Record<string, number> = {};
const note = (k: string, info?: any) => {
  bad[k] = (bad[k] || 0) + 1;
  if (bad[k] <= 2 && info) console.log('BAD', k, JSON.stringify(info).slice(0, 260));
};

// 麻将：108 张牌必须张张都在（手牌/副露/牌墙/牌河）
for (let g = 0; g < 400; g++) {
  const s = new Session(mahjong as any, { seed: 41000 + g, seats: 4, opts: {} });
  for (let i = 0; i < 20000; i++) {
    const a = (s as any).ask, st = (s as any).state;
    if (!a) { if (st.phase === 'over') break; continue; }
    // 每一步都查
    const tiles = st.hands.reduce((x: number, h: number[]) => x + h.length, 0)
      + st.melds.reduce((x: number, ms: any[]) => x + ms.reduce((y: number, m: any) => y + (m.t === 'peng' ? 3 : 4), 0), 0)
      + st.wall.length + st.discards.reduce((x: number, d: number[]) => x + d.length, 0);
    if (tiles !== 108) note('mj-tiles', { phase: st.phase, tiles });
    for (const h of st.hands) if (h.length > 14) note('mj-hand>14', { n: h.length });
    (s as any).answer((mahjong as any).ai(st, a));
  }
}
// 斗地主：54 / 108 张守恒
for (const [def, decks, seats] of [[doudizhu3, 1, 3], [doudizhu4, 2, 4]] as any[]) {
  const total = 54 * decks;
  for (let g = 0; g < 200; g++) {
    const s = new Session(def, { seed: 51000 + g, seats, opts: {} });
    for (let i = 0; i < 8000; i++) {
      const a = (s as any).ask, st = (s as any).state;
      if (!a) { if (st.phase === 'over') break; continue; }
      const held = st.hand.reduce((x: number, h: number[]) => x + h.length, 0);
      const played = (st.used || []).reduce((x: number, u: number) => x + u, 0);
      if (held + played + st.bottom.length !== total) note(`ddz-tiles-${seats}`, { held, played, bottom: st.bottom.length });
      (s as any).answer(def.ai(st, a));
    }
  }
}
// 军棋：存活数 + 阵亡数 = 50
for (let g = 0; g < 200; g++) {
  const s = new Session(junqi as any, { seed: 61000 + g, seats: 2, opts: {} });
  for (let i = 0; i < 8000; i++) {
    const a = (s as any).ask, st = (s as any).state;
    if (!a) { if (st.phase === 'over') break; continue; }
    const alive = st.pieces.filter((p: any) => !p.dead).length;
    if (alive + st.dead.length !== 50) note('jq-count', { alive, dead: st.dead.length });
    (s as any).answer((junqi as any).ai(st, a));
  }
}
// 象棋：棋子只减不增，且不能出现两个将
for (let g = 0; g < 200; g++) {
  const s = new Session(xiangqi as any, { seed: 71000 + g, seats: 2, opts: {} });
  let prev = 32;
  for (let i = 0; i < 8000; i++) {
    const a = (s as any).ask, st = (s as any).state;
    if (!a) { if (st.phase === 'over') break; continue; }
    const n = st.board.filter((x: number) => x !== 0).length;
    if (n > prev) note('xq-piece-grow', { n, prev });
    const kings = st.board.filter((x: number) => x === 1 || x === 9).length;
    if (kings > 2) note('xq-kings', { kings });
    prev = n;
    (s as any).answer((xiangqi as any).ai(st, a));
  }
}
console.log(JSON.stringify(bad));
