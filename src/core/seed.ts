/** 每局开局用的种子。
 *
 *  这里以前是「时钟取模」的写法（Date.now() % 100000 + N）：种子空间只有 10 万种，
 *  而且每 100 秒就重复一轮。实测（假时钟把两次开局固定在同一个毫秒）两次进入同一款
 *  游戏拿到的 17 张手牌逐张一致——两台设备同一毫秒开局、或者同一个人连开，发的是完全
 *  同一副牌；连打三百多局之后（10 万空间的生日问题），「和以前的某一局一模一样」的
 *  概率就过半。
 *
 *  这不只是牌感问题：「再来一局」的战绩去重（recordOnce 按 `${gameId}:${seed}` 记 key）
 *  和本桌累计（Table.settleTotal 的 cfgKey 是 `${seed}:${seats}`）都拿种子判重，撞上就把
 *  两局当成一局，战绩局数、本桌分数直接漏记。所以种子必须每局唯一：混入 32 位随机量、
 *  叠加上一局的扰动，并记住最近 2048 局用过的种子，保证同一台设备连着打不会重样。 */
let prev = 0;
const recent: number[] = [];
const KEEP = 2048;

function pick(): number {
  const t = Date.now() & 0xffffffff;
  const r = Math.floor(Math.random() * 0x100000000) >>> 0;
  return (t ^ r ^ ((prev * 1103515245 + 12345) >>> 0)) >>> 0;
}

function remember(s: number): number {
  prev = s;
  recent.push(s);
  if (recent.length > KEEP) recent.shift();
  return s;
}

export function newSeed(): number {
  for (let i = 0; i < 16; i++) {
    const s = pick();
    if (s && s !== prev && !recent.includes(s)) return remember(s);
  }
  // 极端情况（时钟与随机数都被钉死）：退回按黄金分割步长递增，至少不会两局同一种子
  return remember((prev + 0x9e3779b9) >>> 0 || 1);
}
