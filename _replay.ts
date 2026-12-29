import { Session } from './src/core/session';
import { doudizhu3, doudizhu4 } from './src/games/doudizhu/engine';
import { xiangqi } from './src/games/xiangqi/engine';
import { junqi } from './src/games/junqi/engine';
import { mahjong } from './src/games/mahjong/engine';

const games: any[] = [doudizhu3, doudizhu4, xiangqi, junqi, mahjong];
let bad = 0;
for (const g of games) {
  for (const seed of [11, 222, 3333]) {
    const cfg = { seed, seats: g === doudizhu4 ? 4 : g === doudizhu3 ? 3 : g === xiangqi ? 2 : g === junqi ? 2 : 4, opts: {} };
    const s = new Session(g, cfg);
    let guard = 0;
    while (!s.over && guard++ < 4000) {
      if (!s.ask) break;
      s.answer(g.ai(s.state, { ...s.ask, seat: s.ask.seat }));
    }
    const a = JSON.stringify(s.state);
    const r = Session.replay(g, cfg, s.log);
    const b = JSON.stringify(r.state);
    if (a !== b) {
      bad++;
      // 找第一个分歧点
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      console.log('X', g.id, 'seed', seed, 'lenA', a.length, 'lenB', b.length, 'at', i, '\n A:', a.slice(Math.max(0, i - 120), i + 120), '\n B:', b.slice(Math.max(0, i - 120), i + 120));
    }
    if (s.log.length > 2000) console.log('!', g.id, 'log too long', s.log.length);
  }
}
console.log(bad === 0 ? 'REPLAY_OK' : `REPLAY_BAD ${bad}`);
