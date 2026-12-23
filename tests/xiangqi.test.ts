import { describe, expect, it } from 'vitest';
import { START, allLegal, inCheck, kingsFacing, xiangqi, bestMove, orderMoves, idx, pickMove, repetitionResult } from '../src/games/xiangqi/engine';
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
});
