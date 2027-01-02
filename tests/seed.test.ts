import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { newSeed } from '../src/core/seed';

afterEach(() => vi.restoreAllMocks());

describe('newSeed：每局种子必须唯一', () => {
  it('时钟钉死在同一毫秒时，连打 2000 局也不重复（旧写法每局都同一个种子）', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1780000000123);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const s = newSeed();
      expect(Number.isInteger(s)).toBe(true);
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(0xffffffff);
      seen.add(s);
    }
    expect(seen.size).toBe(2000);
  });

  it('相隔 100 秒（旧写法的重复周期）也不会撞上同一个种子', () => {
    let t = 1780000000000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    const a = newSeed();
    t += 100000;
    const b = newSeed();
    expect(a).not.toBe(b);
  });

  it('连随机数也被固定时仍然各不相同，不会连续两局同一种子', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1780000000123);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const got = new Set([newSeed(), newSeed(), newSeed(), newSeed()]);
    expect(got.size).toBe(4);
  });

  it('源码里不再有「时钟取模」的旧种子写法', () => {
    const root = path.join(__dirname, '..');
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? walk(path.join(dir, d.name)) : d.name.endsWith('.ts') ? [path.join(dir, d.name)] : [],
      );
    const bad = walk(path.join(root, 'src'))
      // 种子模块自己的说明注释里要点明旧写法，跳过它
      .filter((f) => path.relative(root, f) !== path.join('src', 'core', 'seed.ts'))
      .filter((f) => /Date\.now\(\)\s*%\s*100000/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(bad).toEqual([]);
  });
});
