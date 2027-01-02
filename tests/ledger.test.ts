import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/session';
import { ledgerKind, mahjong } from '../src/games/mahjong/engine';

/** 血流成河的账目自查：结算面板是把 ledger 拼出来的，ledger 一旦和 scores 对不上，
 *  玩家看到的明细就永远加不出自己那行的分数。 */
describe('麻将账目与收局文案', () => {
  const games = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const s = new Session(mahjong, { seed: 5000 + i * 17, seats: 4, opts: {} });
      let k = 0;
      while (s.ask && k++ < 4000) s.answer(mahjong.ai(s.state, s.ask));
      return s.state as any;
    });

  it('每座 ledger 求和 == scores，gid 组内零和，全桌零和', () => {
    for (const st of games(40)) {
      expect(st.phase).toBe('over');
      const led: any[] = st.ledger || [];
      expect(led.length).toBeGreaterThan(0);
      const sum = [0, 0, 0, 0];
      for (const l of led) {
        expect(typeof l.d).toBe('number');
        expect(l.seat).toBeGreaterThanOrEqual(0);
        expect(l.seat).toBeLessThan(4);
        sum[l.seat] += l.d;
      }
      expect(sum).toEqual(st.scores);
      expect(st.scores.reduce((a: number, b: number) => a + b, 0)).toBe(0);
      const g = new Map<number, number>();
      for (const l of led) if (typeof l.gid === 'number') g.set(l.gid, (g.get(l.gid) || 0) + l.d);
      for (const [gid, d] of g) expect(`${gid}:${d}`).toContain(':0');
    }
  }, 120000);

  it('一个人都没胡时，文案跟着「有没有赔分」走，不笼统写流局', () => {
    let checked = 0;
    for (const st of games(40)) {
      if (st.wins.length) {
        expect(st.reason).toBe('牌摸完了，结算');
        continue;
      }
      checked++;
      const pen = (st.ledger as any[]).some((l) => /花猪|查大叫|未听牌/.test(l.why));
      expect(st.reason).toContain('无人胡牌');
      expect(st.reason.includes('赔分')).toBe(pen);
    }
    expect(checked).toBeGreaterThan(0); // 确实跑到了无人胡牌的局，不然这条断言等于没跑
  }, 120000);
  it('「收赔账」只收杠/花猪/查大叫，杠上花、抢杠胡的胡分不能被算成杠', () => {
    let gangRows = 0;
    let huRows = 0;
    for (const st of games(80)) {
      for (const l of st.ledger as any[]) {
        const k = ledgerKind(l.why);
        if (/自摸|点炮/.test(l.why)) {
          // 胡牌进账（含「杠上花」「抢杠胡」这类带杠字的番名）在每条胡牌行里单独显示
          expect(`${l.why} => ${k}`).toBe(`${l.why} => `);
          huRows++;
        } else if (k) {
          expect(['杠', '花猪', '查大叫']).toContain(k);
          gangRows++;
        }
      }
    }
    expect(huRows).toBeGreaterThan(0);
    expect(gangRows).toBeGreaterThan(0); // 两类都真跑到了，断言才有意义
  }, 120000);
});
