import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** 界面接线的自查：结算卡、战绩记录这些「每款都得有」的东西，漏一款不会有任何报错，
 *  只会安静地少功能。象棋就是活例子——recordOnce/showOver 都 import 进来了，
 *  却一次都没调用，打完只剩一行小字，战绩永远是空的。 */
const src = (f: string) => readFileSync(new URL(`../src/ui/games/${f}`, import.meta.url), 'utf8');
const calls = (s: string, name: string) => (s.match(new RegExp(`\\b${name}\\(`, 'g')) || []).length;

describe('五款游戏的结算接线', () => {
  it('每款收局都要记一次战绩（recordOnce 真的被调用，而不只是 import）', () => {
    for (const f of ['ddz.ts', 'jq.ts', 'mj.ts', 'xq.ts']) {
      const s = src(f);
      expect(`${f}:${calls(s, 'recordOnce')}`).not.toBe(`${f}:0`);
      expect(s).toContain('recText(');
    }
  });

  it('两款棋都用共用的结算层，并且收局时会撤掉', () => {
    for (const [f, id] of [
      ['jq.ts', 'junqi'],
      ['xq.ts', 'xiangqi'],
    ]) {
      const s = src(f);
      expect(`${f}:${s.includes(`showOver('${id}'`)}`).toBe(`${f}:true`);
      expect(`${f}:${s.includes(`clearOver('${id}'`)}`).toBe(`${f}:true`);
    }
  });
  it('客人收到「开下一局」也要把关掉的结算卡忘掉，不然之后每局都看不到结算', () => {
    const t = readFileSync(new URL('../src/net/table.ts', import.meta.url), 'utf8');
    const at = t.lastIndexOf("m.k === 'go'");
    const go = t.slice(at, t.indexOf("m.k === 'ans'", at));
    expect(go).toContain('ovDismissed.clear()');
  });
  it('回房彻底失败时要把 sessionStorage 里「我还在房间里」一起清掉', () => {
    const s = readFileSync(new URL('../src/ui/app.ts', import.meta.url), 'utf8');
    const at = s.lastIndexOf('clearLastRoom(code)');
    const tail = s.slice(at, at + 400);
    expect(tail).toContain('clearInRoom()');
  });
});
