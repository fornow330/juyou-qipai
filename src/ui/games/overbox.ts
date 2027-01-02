/** 棋类和牌类共用的结算层：突出「谁赢了、为什么、下一局怎么开」。
 *  只由各游戏的 render 调用，phase 回到进行中时自动撤掉。 */
import { newSeed } from '../../core/seed';

/** 玩家主动点了「看看棋盘」关掉的那些：本局内别再自己弹回来，
 *  否则聊天、延迟之类的重绘一发生，结算层又盖上来，牌面根本看不全。
 *  记在桌上（Table.ovDismissed），换桌/开下一局就自动忘掉。 */
function dismissedOf(c: any): Set<string> {
  const t = c?.table;
  if (t && t.ovDismissed instanceof Set) return t.ovDismissed;
  return fallback;
}
const fallback = new Set<string>();

/** 关掉结算层不是把它删掉：牌面要看，但开局入口不能跟着一起消失。
 *  以前「看看棋盘」一点，整层没了，房主再想开一局只能退出重进；
 *  客人那头会拿到一颗点了没反应的「再来一局」空壳。 */
export function shrinkOver(div: HTMLElement, canAgain: boolean) {
  div.classList.add('mini');
  div.innerHTML = canAgain
    ? '<button class="btn sm" data-again>再来一局</button>'
    : '<div class="sub" style="margin:0">等房主开下一局</div>';
}

export function showOver(
  key: string,
  title: string,
  sub: string,
  c: any,
  rows = '',
  /** 这一局之后的历史战绩（「12 局 · 7 胜 3 负」），没有就不显示 */
  rec = '',
  /** 我赢了/和了：标题换金色，输了用白字，不用自己读文字判 */
  win = false,
) {
  const dismissed = dismissedOf(c);
  if (dismissed.has(key)) return;
  if (document.querySelector(`[data-over="${key}"]`)) return;
  const canAgain = c.table.mode !== 'guest';
  const div = document.createElement('div');
  div.className = 'overlay';
  div.dataset.over = key;
  div.innerHTML = `<div class="card2 ${win ? 'won' : 'lost'}">
    <h2>${title}</h2>
    <div class="sub">${sub}</div>
    ${rec ? `<div class="recrow">${rec}</div>` : ''}
    ${rows ? `<div class="ovrows">${rows}</div>` : ''}
    <div class="obtns">
      ${canAgain ? '<button class="btn" data-again>再来一局</button>' : '<div class="sub">等房主开下一局</div>'}
      <button class="btn ghost sm" data-close>看看棋盘</button>
    </div>
  </div>`;
  document.body.appendChild(div);
  div.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-again')) {
      div.remove();
      dismissedOf(c).delete(key);
      c.table.restart({ seed: newSeed(), seats: c.table.seats.length, opts: {} });
    } else if (t.hasAttribute('data-close')) {
      // 收成右下角一颗小按钮，而不是整个删掉：
      // 棋盘要看得见，但「再来一局」的入口不能跟着一起消失（以前关掉就只剩退房一条路）
      dismissed.add(key);
      shrinkOver(div, canAgain);
    }
  };
}

/** 本桌累计：连打几局的人最关心的就是这一行（牌类、棋类共用） */
export function totLine(c: any) {
  const t = c.table;
  if (!t || !t.rounds || !t.total || !t.total.length) return '';
  const me = t.total[c.mySeat] || 0;
  // 这行一直写「本桌 N 局累计 −12」，看着像全桌总和，其实是自己那本账。
  // 数字前面补上「你」，跟下面「我 −12」那一行就能对上看
  return `<div class="totrow">本桌 ${t.rounds} 局 · 你 <b class="${me > 0 ? 'win' : ''}">${
    me > 0 ? '+' : ''
  }${me}</b> 分</div>`;
}

export function clearOver(key: string, c?: any) {
  fallback.delete(key);
  // 连桌上记的那份一起忘：只清 DOM 的话，下一局 showOver 还会被同一条 key 拦住
  if (c) dismissedOf(c).delete(key);
  document.querySelectorAll(`[data-over="${key}"]`).forEach((n) => n.remove());
}
