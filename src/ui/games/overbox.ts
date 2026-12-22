/** 棋类和牌类共用的结算层：突出「谁赢了、为什么、下一局怎么开」。
 *  只由各游戏的 render 调用，phase 回到进行中时自动撤掉。 */
export function showOver(
  key: string,
  title: string,
  sub: string,
  c: any,
  rows = '',
) {
  if (document.querySelector(`[data-over="${key}"]`)) return;
  const canAgain = c.table.mode !== 'guest';
  const div = document.createElement('div');
  div.className = 'overlay';
  div.dataset.over = key;
  div.innerHTML = `<div class="card2">
    <h2>${title}</h2>
    <div class="sub">${sub}</div>
    ${rows ? `<div style="margin:10px 0">${rows}</div>` : ''}
    ${canAgain ? '<button class="btn" data-again>再来一局</button>' : '<div class="sub">等房主开下一局</div>'}
    <div style="height:10px"></div>
    <button class="btn ghost sm" data-close>看看棋盘</button>
  </div>`;
  document.body.appendChild(div);
  div.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-again')) {
      div.remove();
      c.table.restart({ seed: (Date.now() % 100000) + 7, seats: c.table.seats.length, opts: {} });
    } else if (t.hasAttribute('data-close')) div.remove();
  };
}

export function clearOver(key: string) {
  document.querySelectorAll(`[data-over="${key}"]`).forEach((n) => n.remove());
}
