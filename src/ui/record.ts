/** 战绩：每款玩法各记一份，存在本机（localStorage），退出再进还在。
 *  只记自己这一侧：胜 / 和 / 负 / 局数。联机时四家各记各的，不互相影响。 */

export interface Rec {
  n: number;
  w: number;
  d: number;
  l: number;
}

const KEY = 'qipai.rec.v1';

function load(): Record<string, Rec> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const j = JSON.parse(raw);
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function save(all: Record<string, Rec>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
}

export function getRec(gameId: string): Rec {
  const r = load()[gameId];
  return r && typeof r.n === 'number' ? r : { n: 0, w: 0, d: 0, l: 0 };
}

/** 这一局只记一次：同一个 key 记过就跳过（重画、以及刷新后重放到终局都会反复走到这里）。
 *
 *  这里原来是个纯内存的 Set：刷新页面就清空，于是「房主手滑刷新后自动接回原局面」
 *  或者「客人重连后把整局日志重放到终局」这两种情况，会把同一局再记一遍，战绩局数
 *  直接 +1。现在把记过的 key 落到 localStorage（只留最近 200 条），刷新之后照样认得出。 */
const SEEN_KEY = 'qipai.rec.seen.v1';
const SEEN_KEEP = 200;

function loadSeen(): string[] {
  try {
    const j = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(j) ? j.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const seen = new Set<string>(loadSeen());

function markSeen(k: string) {
  seen.add(k);
  try {
    const arr = [...seen];
    localStorage.setItem(SEEN_KEY, JSON.stringify(arr.slice(-SEEN_KEEP)));
  } catch {}
}

export function recordOnce(gameId: string, key: string, res: 'w' | 'd' | 'l'): Rec {
  const k = `${gameId}:${key}`;
  if (seen.has(k)) return getRec(gameId);
  markSeen(k);
  const all = load();
  const r = all[gameId] || { n: 0, w: 0, d: 0, l: 0 };
  r.n++;
  r[res]++;
  all[gameId] = r;
  save(all);
  return r;
}

/** 「3 局 · 2 胜 1 负」，一行够看 */
export function recText(r: Rec): string {
  if (!r.n) return '还没有战绩';
  // 结算层里这行紧挨着「本桌 N 局 · 你 X 分」，两行都是「N 局」容易看串：
  // 前者是本机打过的全部局数（历史），后者是这一桌。给它加个头
  const bits = [`战绩 ${r.n} 局`];
  if (r.w) bits.push(`${r.w} 胜`);
  if (r.d) bits.push(`${r.d} 平`);
  if (r.l) bits.push(`${r.l} 负`);
  return bits.join(' · ');
}

/** 首页卡片角上那颗小字 */
export function recBadge(gameId: string): string {
  const r = getRec(gameId);
  if (!r.n) return '';
  const rate = Math.round((r.w / r.n) * 100);
  return `${r.w}胜${r.l}负 · ${rate}%`;
}
