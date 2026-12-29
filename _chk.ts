import { legalMoves, roadNeighbors } from './src/games/junqi/engine';
const cell = (x: number, y: number) => y * 5 + x;
const T: any = { Siling: 1, Junzhang: 2, Shizhang: 3, Lvzhang: 4, Tuanzhang: 5, Yingzhang: 6, Lianzhang: 7, Paizhang: 8, Gongbing: 9, Zhadan: 10, Dilei: 11, Junqi: 12 };
// 按截图摆：我方(0) 黄、敌方(1) 红
const mine: [number, number, number][] = [
  [1, 4, T.Shizhang], [2, 5, T.Lvzhang], [1, 6, T.Lianzhang], [3, 6, T.Yingzhang],
  [1, 7, T.Tuanzhang], [3, 8, T.Siling], [4, 8, T.Gongbing], [0, 9, T.Paizhang],
  [1, 9, T.Paizhang], [0, 10, T.Gongbing], [2, 10, T.Junzhang], [4, 10, T.Shizhang],
  [2, 11, T.Paizhang], [0, 11, T.Zhadan], [1, 11, T.Junqi], [2, 8, T.Tuanzhang],
  [1, 10, T.Dilei], [3, 10, T.Dilei], [4, 11, T.Dilei], [3, 9, T.Lianzhang],
  [4, 9, T.Lianzhang], [0, 8, T.Gongbing],
];
const pieces: any[] = mine.map(([x, y, t]) => ({ o: 0, t, c: cell(x, y), dead: false, rev: false }));
// 敌方只放几个占位（不影响我方走法判断本身）
for (const [x, y] of [[1, 0], [2, 0], [3, 0], [4, 0], [1, 1], [0, 2], [2, 2], [4, 2], [1, 3], [2, 3], [3, 3], [2, 5], [4, 5], [4, 6], [4, 7]] as [number, number][])
  pieces.push({ o: 1, t: T.Paizhang, c: cell(x, y), dead: false, rev: false });
const st: any = { seed: 1, pieces, turn: 0, last: null, phase: 'play', winner: -1, reason: '', quiet: 0, log: [], dead: [] };
const name = (i: number) => `(${i % 5},${Math.floor(i / 5)})`;
const lm = legalMoves(st, 0);
const fromY = cell(3, 6);
console.log('营长(3,6) 可走:', lm.filter((m) => m.from === fromY).map((m) => name(m.to)).join(' '));
console.log('(3,6) 邻居:', roadNeighbors(fromY).map(name).join(' '));
const fromLv = cell(2, 5);
console.log('旅长(2,5) 可走:', lm.filter((m) => m.from === fromLv).map((m) => name(m.to)).join(' '));
console.log('(2,5) 邻居:', roadNeighbors(fromLv).map(name).join(' '));
console.log('行营(2,6) 邻居:', roadNeighbors(cell(2, 6)).map(name).join(' '));
