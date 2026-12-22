import { describe, expect, it } from 'vitest';
import { START, allLegal, inCheck, kingsFacing, xiangqi, bestMove, orderMoves, idx, pickMove } from '../src/games/xiangqi/engine';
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
  it('将不能走出九宫', () => {
    const b = START.slice();
    const moves = allLegal(b, 0).filter(([f]) => f === idx(4, 9));
    expect(moves.every(([, t]) => t % 9 >= 3 && t % 9 <= 5 && Math.floor(t / 9) >= 7)).toBe(true);
    expect(orderMoves(b, 0).length).toBe(44);
  });
});
