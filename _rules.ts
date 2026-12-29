import { detect, beats } from './src/games/doudizhu/engine';
import { pseudoMoves, idx, kingsFacing, START, allLegal } from './src/games/xiangqi/engine';
import { legalMoves as jqMoves, cell, isRail, isCamp } from './src/games/junqi/engine';

let bad = 0;
const ck = (name: string, got: any, want: any) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log('X', name, '|got', JSON.stringify(got), '|want', JSON.stringify(want)); }
};
const K = (a: number[]) => detect(a)?.k ?? null;

/* ---- 斗地主 ---- */
ck('单', K([9]), 'single');
ck('对', K([9, 9]), 'pair');
ck('三', K([9, 9, 9]), 'trio');
ck('三带一', K([9, 9, 9, 4]), 'trio1');
ck('三带二', K([9, 9, 9, 4, 4]), 'trio2');
ck('三带三非法', K([9, 9, 9, 4, 4, 4]), null);
ck('顺子5', K([3, 4, 5, 6, 7]), 'straight');
ck('顺子4非法', K([3, 4, 5, 6]), null);
ck('顺子含2非法', K([11, 12, 13, 14, 15]), null);
ck('连对3', K([5, 5, 6, 6, 7, 7]), 'pairseq');
ck('连对2非法', K([5, 5, 6, 6]), null);
ck('炸弹', K([9, 9, 9, 9]), 'bomb');
ck('王炸', K([16, 17]), 'rocket');
ck('双王不同张非法', K([16, 16]), null);
ck('飞机', K([9, 9, 9, 10, 10, 10]), 'plane');
ck('飞机带单', K([9, 9, 9, 10, 10, 10, 3, 4]), 'plane1');
ck('飞机带对', K([9, 9, 9, 10, 10, 10, 3, 3, 4, 4]), 'plane2');
ck('四带二单', K([9, 9, 9, 9, 3, 5]), 'four1');
ck('四带两对', K([9, 9, 9, 9, 3, 3, 5, 5]), 'four2');
ck('炸弹压顺子', beats(detect([3, 4, 5, 6, 7]), detect([9, 9, 9, 9])!), true);
ck('王炸压炸弹', beats(detect([9, 9, 9, 9]), detect([16, 17])!), true);
ck('炸弹不压王炸', beats(detect([16, 17]), detect([9, 9, 9, 9])!), false);
ck('同型比大小', beats(detect([9]), detect([10])!), true);
ck('张数不同不能压', beats(detect([9, 9, 9]), detect([10, 10])!), false);
ck('顺子长度不同不能压', beats(detect([3, 4, 5, 6, 7]), detect([4, 5, 6, 7, 8, 9])!), false);
ck('2 单张最大', beats(detect([14]), detect([15])!), true);

/* ---- 象棋 ---- */
const empty = () => new Array(90).fill(0);
const xy = (n: number) => `${n % 9},${(n / 9) | 0}`;
const mv = (b: number[], from: number) => pseudoMoves(b, from).map(xy).sort();
{ // 象塞眼：红象 (2,9)
  const b = empty(); b[idx(2, 9)] = 3;
  ck('象两路', mv(b, idx(2, 9)), ['0,7', '4,7']);
  b[idx(3, 8)] = 7;
  ck('塞象眼剩一路', mv(b, idx(2, 9)), ['0,7']);
}
{ // 象不过河
  const b = empty(); b[idx(4, 4)] = 3;
  ck('象过河格非法（红象只能在自己半场）', mv(b, idx(4, 4)), ['2,6', '6,6']);
}
{ // 炮隔一子吃
  const b = empty(); b[idx(0, 5)] = 6; b[idx(2, 5)] = 7; b[idx(4, 5)] = 13;
  const m = mv(b, idx(0, 5));
  ck('炮隔子吃', m.includes('4,5'), true);
  ck('炮不能吃炮架', m.includes('2,5'), false);
  ck('炮能走到炮架前一格', m.includes('1,5'), true);
}
{ // 马蹩腿
  const b = empty(); b[idx(4, 4)] = 4; b[idx(4, 3)] = 7;
  const m = mv(b, idx(4, 4));
  ck('马腿挡上方两落点', m.filter((s) => s === '3,2' || s === '5,2'), []);
  ck('马其余六点还在', m.length, 6);
}
{ // 兵
  const b = empty(); b[idx(4, 6)] = 7;
  ck('红兵未过河只直走', mv(b, idx(4, 6)), ['4,5']);
  b[idx(4, 3)] = 7;
  ck('红兵过河可横走', mv(b, idx(4, 3)).sort(), ['3,3', '4,2', '5,3']);
}
{ // 将帅照面
  const b = empty(); b[idx(4, 0)] = 9; b[idx(4, 9)] = 1;
  ck('照面', kingsFacing(b), true);
  b[idx(4, 5)] = 7;
  ck('挡住不算照面', kingsFacing(b), false);
}
ck('开局红方着法数', allLegal(START, 0).length, 44);
ck('开局黑方着法数', allLegal(START, 1).length, 44);

/* ---- 军棋 ---- */
const mk = (pieces: any[]) => ({ seed: 1, pieces, turn: 0, last: null, phase: 'play', winner: -1, reason: '', quiet: 0, log: [], dead: [] }) as any;
{
  const st = mk([{ o: 0, t: 2, c: cell(0, 5), dead: false, rev: false }]);
  const m = jqMoves(st, 0).filter((z) => z.from === cell(0, 5)).map((z) => `${z.to % 5},${(z.to / 5) | 0}`);
  ck('铁路纵贯整列', [m.includes('0,0'), m.includes('0,11')], [true, true]);
  ck('铁路格判定', [isRail(cell(0, 5)), isRail(cell(2, 1)), isRail(cell(1, 2)), isCamp(cell(1, 2))], [true, true, false, true]);
}
{ // 行营斜走 + 普通格无斜
  const st = mk([{ o: 0, t: 6, c: cell(1, 7), dead: false, rev: false }]);
  const m = jqMoves(st, 0).filter((z) => z.from === cell(1, 7)).map((z) => `${z.to % 5},${(z.to / 5) | 0}`).sort();
  ck('行营8方向', m.length, 8);
  const st2 = mk([{ o: 0, t: 6, c: cell(1, 8), dead: false, rev: false }]);
  const m2 = jqMoves(st2, 0).filter((z) => z.from === cell(1, 8)).map((z) => `${z.to % 5},${(z.to / 5) | 0}`).sort();
  ck('普通格只4方向', m2.length, 4);
}
{ // 地雷 / 军旗 不能动
  const st = mk([{ o: 0, t: 11, c: cell(1, 10), dead: false, rev: false }, { o: 0, t: 12, c: cell(1, 11), dead: false, rev: false }]);
  ck('雷和旗不动', jqMoves(st, 0).length, 0);
}
{ // 进了大本营不能动
  const st = mk([{ o: 0, t: 2, c: cell(1, 11), dead: false, rev: false }]);
  ck('大本营冻结', jqMoves(st, 0).length, 0);
}
{ // 不能进自己的大本营
  const st = mk([{ o: 0, t: 2, c: cell(1, 10), dead: false, rev: false }]);
  const m = jqMoves(st, 0).filter((z) => z.from === cell(1, 10)).map((z) => z.to);
  ck('不能进自家大本营', m.includes(cell(1, 11)), false);
}
console.log(bad === 0 ? 'ALL_RULES_OK' : `BAD ${bad}`);
