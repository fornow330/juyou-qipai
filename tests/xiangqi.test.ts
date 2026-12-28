import { describe, expect, it } from 'vitest';
import { START, allLegal, inCheck, kingsFacing, xiangqi, bestMove, orderMoves, idx, pickMove, repetitionResult, notate, K, P } from '../src/games/xiangqi/engine';
import { Session } from '../src/core/session';

describe('象棋', () => {
  it('开局 44 步', () => {
    expect(allLegal(START, 0).length).toBe(44);
    expect(allLegal(START, 1).length).toBe(44);
  });
  it('将帅照面算将军', () => {
    const b = START.slice();
    b.fill(0);
    b[idx(4, 9)] = 1;
    b[idx(4, 0)] = 8 + 1;
    expect(kingsFacing(b)).toBe(true);
    expect(inCheck(b, 0)).toBe(true);
    b[idx(4, 5)] = 5;
    expect(kingsFacing(b)).toBe(false);
  });
  it('马腿被蹩走不动', () => {
    const b = START.slice();
    const n = idx(1, 0);
    const before = allLegal(b, 1).filter(([f]) => f === n).length;
    b[idx(1, 1)] = 7;
    const after = allLegal(b, 1).filter(([f]) => f === n).length;
    expect(after).toBeLessThan(before);
  });
  it('AI 对下 12 局跑得动', () => {
    for (let i = 0; i < 12; i++) {
      const s = new Session(xiangqi, { seed: i, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 300) {
        const m = bestMove(s.state.board, s.ask.seat, 2)!;
        s.answer(m);
      }
      expect(n).toBeGreaterThan(4);
    }
  }, 120000);
  it('AI 会吃白送的车', () => {
    const b = START.slice();
    b.fill(0);
    b[idx(4, 9)] = 1;
    b[idx(4, 0)] = 8 + 1;
    b[idx(4, 4)] = 5;
    b[idx(4, 2)] = 8 + 5;
    const mv = bestMove(b, 0, 3)!;
    expect(mv[1]).toBe(idx(4, 2));
  });
  it('AI 不会在两步之间来回打转（不再几乎每局三次重复和棋）', () => {
    let repeatEnd = 0;
    const total = 8;
    for (let i = 0; i < total; i++) {
      const s = new Session(xiangqi, { seed: 400 + i, seats: 2, opts: {} });
      let n = 0;
      while (s.ask && n++ < 600) s.answer(pickMove(s.state, 2) || orderMoves(s.state.board, s.state.turn)[0]);
      expect(s.over).toBe(true);
      if (s.state.reason === '三次重复局面') repeatEnd++;
    }
    expect(repeatEnd).toBeLessThan(total);
  }, 180000);
  it('同一局面第三次出现时：一直将军的那方判负，两边都没连将才作和', () => {
    const H = (k: string, by: number, chk: number) => ({ k, by, chk });
    // 红方连将：红每步都让黑被将
    const longCheck = [
      H('A', -1, -1),
      H('B', 0, 1),
      H('BBB', 1, -1),
      H('A', 0, 1),
      H('B', 1, -1),
      H('A', 0, 1),
      H('B', 1, -1),
    ];
    expect(repetitionResult(longCheck, 'B')).toEqual({ winner: 1, reason: '长将判负' });
    // 黑方连将则反过来
    const flip = longCheck.map((h) => ({ k: h.k, by: h.by < 0 ? -1 : 1 - h.by, chk: h.chk < 0 ? -1 : 1 - h.chk }));
    expect(repetitionResult(flip, 'B')).toEqual({ winner: 0, reason: '长将判负' });
    // 没有将军，单纯来回走：和棋
    const quiet = [H('A', -1, -1), H('B', 0, -1), H('A', 1, -1), H('B', 0, -1), H('A', 1, -1), H('B', 0, -1)];
    expect(repetitionResult(quiet, 'A')).toEqual({ winner: 2, reason: '三次重复局面' });
    // 两边都在将：也算和
    const both = [H('A', -1, -1), H('B', 0, 1), H('A', 1, 0), H('B', 0, 1), H('A', 1, 0), H('B', 0, 1)];
    expect(repetitionResult(both, 'A')).toEqual({ winner: 2, reason: '三次重复局面' });
  });
  it('将不能走出九宫', () => {
    const b = START.slice();
    const moves = allLegal(b, 0).filter(([f]) => f === idx(4, 9));
    expect(moves.every(([, t]) => t % 9 >= 3 && t % 9 <= 5 && Math.floor(t / 9) >= 7)).toBe(true);
    expect(orderMoves(b, 0).length).toBe(44);
  });
  it('开局不吃子：搜索不能因为看得浅就去兑子', () => {
    // 老版本的 3 层搜索会在第一手就「炮二进七」弃炮吃马，加了静止搜索之后
    // 首着必须是炮/马/兵的常规着法，绝不第一手就吃子。
    const m = bestMove(START, 0, 3)!;
    expect(START[m[1]]).toBe(0);
    expect([idx(1, 7), idx(7, 7)]).toContain(m[0]);
    // 炮只能平到中路或进退，不能一步飞到对方半场
    expect(Math.floor(m[1] / 9)).toBeGreaterThanOrEqual(5);
  });
  it('同一局面算两次得同一步：搜到节点上限也必须稳定', () => {
    // 搜索里有节点上限兜底，用节点数而不是时间就是为了这个：
    // 联机锁步下两边各自算，机器快慢不同会算出不同的着法，一步不合就整局错位。
    const sess = new Session(xiangqi, { seed: 4242, seats: 2, opts: {} });
    for (let i = 0; i < 24 && sess.ask; i++) sess.answer(xiangqi.ai(sess.state, sess.ask));
    const a = pickMove(sess.state, 3);
    const b = pickMove({ ...sess.state, board: sess.state.board.slice() }, 3);
    expect(a).toEqual(b);
  }, 30000);
  it('每一步都落在合法着法里：节点预算用完也不能走野子', () => {
    const sess = new Session(xiangqi, { seed: 777, seats: 2, opts: {} });
    for (let i = 0; i < 80 && sess.ask; i++) {
      const st = sess.state;
      const m = xiangqi.ai(st, sess.ask);
      const legal = allLegal(st.board, st.turn).some(([f, t]) => f === m[0] && t === m[1]);
      expect(legal).toBe(true);
      sess.answer(m);
    }
  }, 60000);
  it('不同种子开局不同：AI 不能每盘下同一盘棋', () => {
    const opens = new Set<string>();
    for (let s = 1; s <= 4; s++) {
      const sess = new Session(xiangqi, { seed: 2000 + s * 77, seats: 2, opts: {} });
      let n = 0;
      while (sess.ask && n < 3) {
        sess.answer(xiangqi.ai(sess.state, sess.ask));
        n++;
      }
      opens.add((sess.state as any).notes.slice(0, 3).map((x: any) => x.txt).join(' '));
    }
    expect(opens.size).toBeGreaterThan(1);
  }, 30000);
});

describe('象棋记谱', () => {
  it('开局几手写对', () => {
    const b = START.slice();
    expect(notate(b, idx(7, 7), idx(4, 7))).toBe('炮二平五');
    expect(notate(b, idx(1, 7), idx(4, 7))).toBe('炮八平五');
    expect(notate(b, idx(7, 2), idx(4, 2))).toBe('炮8平5');
    expect(notate(b, idx(7, 9), idx(6, 7))).toBe('马二进三');
    expect(notate(b, idx(0, 6), idx(0, 5))).toBe('兵九进一');
  });
  it('同列三个用前中后，四个以上中间位用数字', () => {
    const b = new Array(90).fill(0);
    for (const y of [4, 5, 6, 7]) b[idx(2, y)] = P;
    b[idx(4, 9)] = K;
    b[idx(4, 0)] = 9;
    // 红方 y 越小越靠前
    expect(notate(b, idx(2, 4), idx(3, 4)).slice(0, 2)).toBe('前兵');
    expect(notate(b, idx(2, 5), idx(3, 5)).slice(0, 2)).toBe('二兵');
    expect(notate(b, idx(2, 6), idx(3, 6)).slice(0, 2)).toBe('三兵');
    expect(notate(b, idx(2, 7), idx(3, 7)).slice(0, 2)).toBe('后兵');

    const b3 = new Array(90).fill(0);
    for (const y of [4, 5, 6]) b3[idx(2, y)] = P;
    b3[idx(4, 9)] = K;
    b3[idx(4, 0)] = 9;
    expect(notate(b3, idx(2, 5), idx(3, 5)).slice(0, 2)).toBe('中兵');
  });
});
