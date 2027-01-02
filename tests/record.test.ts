import { describe, expect, it, beforeEach, vi } from 'vitest';

/** 极简 localStorage 桩：Node 环境里没有这个 API，而战绩模块在 import 阶段就会读它 */
function stubStorage() {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  } as any);
}

beforeEach(() => {
  stubStorage();
  vi.resetModules();
});

describe('recordOnce：同一局不能记两次', () => {
  it('重画时同 key 只加一次局数', async () => {
    const { recordOnce, getRec } = await import('../src/ui/record');
    recordOnce('xiangqi', '1780000000', 'w');
    recordOnce('xiangqi', '1780000000', 'w');
    recordOnce('xiangqi', '1780000000', 'w');
    expect(getRec('xiangqi')).toEqual({ n: 1, w: 1, d: 0, l: 0 });
  });

  it('刷新后再重放这局（内存清空、存档还在）也不再加一次', async () => {
    const first = await import('../src/ui/record');
    first.recordOnce('xiangqi', '1780000000', 'w');
    expect(first.getRec('xiangqi').n).toBe(1);

    // 模拟整页刷新：模块重新加载，内存里的 seen 归零，localStorage 保留
    vi.resetModules();
    const afterReload = await import('../src/ui/record');
    afterReload.recordOnce('xiangqi', '1780000000', 'w');
    expect(afterReload.getRec('xiangqi')).toEqual({ n: 1, w: 1, d: 0, l: 0 });
  });

  it('换一局照样累加（不会把正常的下一局也吞掉）', async () => {
    const { recordOnce, getRec } = await import('../src/ui/record');
    recordOnce('xiangqi', '1780000001', 'w');
    recordOnce('xiangqi', '1780000002', 'l');
    recordOnce('doudizhu3', '1780000002', 'w');
    expect(getRec('xiangqi')).toEqual({ n: 2, w: 1, d: 0, l: 1 });
    expect(getRec('doudizhu3')).toEqual({ n: 1, w: 1, d: 0, l: 0 });
  });

  it('记过的 key 只留最近 200 条，存档不会无限长', async () => {
    const { recordOnce } = await import('../src/ui/record');
    for (let i = 0; i < 260; i++) recordOnce('junqi', String(1000 + i), 'w');
    const raw = JSON.parse(localStorage.getItem('qipai.rec.seen.v1') || '[]');
    expect(raw.length).toBe(200);
    expect(raw[raw.length - 1]).toBe('junqi:1259');
  });
});
