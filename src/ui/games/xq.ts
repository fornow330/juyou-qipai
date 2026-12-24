import type { Ctx } from '../app';
import { sfxCapture, sfxClack, sfxLose, sfxStep, sfxWin } from '../sfx';
import { clearOver, showOver } from './overbox';
import { pseat } from './seat';
import { PIECE_TXT, colorOf, idx, legalMoves, typeOf } from '../../games/xiangqi/engine';

let xsel = -1;
let lastQid = -1;
/** 上一帧渲染的是哪一局：重开一局 Session 会换新对象，借此清掉已选中的棋子 */
let lastSession: any = null;

export function renderXq(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    lastSession = sess;
    xsel = -1;
  }
  if (ask && ask.qid !== lastQid) {
    lastQid = ask.qid;
    xsel = -1;
  }
  const myTurn = !!ask && ask.seat === c.mySeat;
  const flip = c.mySeat === 1;
  const board: number[] = v.board;
  const targets = xsel >= 0 ? legalMoves(board, xsel) : [];

  const cells: string[] = [];
  for (let dy = 0; dy < 10; dy++) {
    for (let dx = 0; dx < 9; dx++) {
      const x = flip ? 8 - dx : dx;
      const y = flip ? 9 - dy : dy;
      const i = idx(x, y);
      const p = board[i];
      const isSel = xsel === i;
      const isLast = v.last && (v.last.from === i || v.last.to === i);
      const isT = targets.includes(i);
      const cls = ['c'];
      if (isLast) cls.push('last');
      if (p) {
        if (isT) cls.push('tgt');
        const col = colorOf(p);
        const t = typeOf(p);
        const txt = (PIECE_TXT as Record<number, string[]>)[t]?.[col] ?? '?';
        cls.push('has');
        cells.push(`<div class="${cls.join(' ')}" data-cell="${i}">
          <div class="p ${col === 0 ? 'red' : 'blackc'} ${isSel ? 'sel' : ''}">${txt}</div></div>`);
      } else {
        cells.push(`<div class="${cls.join(' ')}" data-cell="${i}">${isT ? '<div class="dot"></div>' : ''}</div>`);
      }
    }
  }

  const sideTxt = (s: number) => (s === 0 ? '红方' : '黑方');
  const opp = 1 - c.mySeat;
  const oppName = c.table.seats[opp]?.name || '电脑';

  {
    // 落子 / 吃子 / 收局各响一次；只在步数或结果真的变了才响
    const st = ((c.table.session && c.table.session.state) || {}) as any;
    sfxStep('xq:move', `m${st.moveNo || 0}`, (prev) => {
      if (prev === undefined || !v.last) return;
      (v.last.cap ? sfxCapture : sfxClack)();
    });
    if (v.phase === 'over') {
      sfxStep('xq:over', `o${v.winner}:${v.reason}:${st.moveNo || 0}`, (prev) => {
        if (prev === undefined) return;
        (v.winner === c.mySeat ? sfxWin : sfxLose)();
      });
    }
  }
  el.innerHTML = `<div class="tablewrap">
    <div class="opps">
      ${pseat({
        seat: opp,
        name: oppName,
        tag: sideTxt(opp).slice(0, 1),
        meta: sideTxt(opp),
        turn: v.turn === opp,
        away: !!c.table.seats[opp]?.away,
      })}
    </div>
    <div class="center fit">
      <div class="xq">${cells.join('')}<div class="riverband">楚 河　　汉 界</div></div>
    </div>
    <div class="mine">
      <div class="tip">${v.phase === 'over' ? (v.winner === 2 ? `和棋：${v.reason}` : `${v.winner === c.mySeat ? '你赢了' : '你输了'}（${v.reason}）`) : myTurn ? `你执${sideTxt(c.mySeat)}，该你走${v.check ? '（被将军！）' : ''}` : `等 ${esc(c.table.seats[ask?.seat ?? -1]?.name || '')} 走棋…`}</div>
      <div class="actions">
        ${v.phase === 'over' && c.table.mode !== 'guest' ? '<button class="btn" data-again>再来一局</button>' : ''}
      </div>
    </div>
  </div>`;

  if (v.phase === 'over') {
    const t = v.winner === 2 ? '和棋' : v.winner === c.mySeat ? '你赢了' : '你输了';
    const sub =
      v.winner === 2
        ? esc(v.reason)
        : v.reason === '绝杀'
          ? `${v.winner === c.mySeat ? esc(oppName) : '你'}被将死`
          : v.reason === '困毙'
            ? `${v.winner === c.mySeat ? esc(oppName) : '你'}无子可动，困毙`
            : v.reason === '长将判负'
              ? `${v.winner === c.mySeat ? esc(oppName) : '你'}一直将军不肯变着，长将判负`
              : esc(v.reason);
    showOver('xiangqi', t, sub, c, '');
  } else clearOver('xiangqi');
  el.querySelectorAll('[data-cell]').forEach((n) => {
    const cell = Number((n as HTMLElement).dataset.cell);
    (n as HTMLElement).onclick = () => {
      if (!myTurn || v.phase === 'over') return;
      const p = board[cell];
      if (xsel >= 0 && targets.includes(cell)) {
        const from = xsel;
        xsel = -1;
        c.answer([from, cell]);
        return;
      }
      if (p && colorOf(p) === c.mySeat) {
        // 点了走不动的子（比如塞了象眼的相）要说话，不然像棋盘坏了
        const can = legalMoves(board, cell).length > 0;
        xsel = xsel === cell ? -1 : cell;
        renderXq(el, c);
        if (!can) c.toast('这枚棋子现在走不动');
        return;
      }
      xsel = -1;
      renderXq(el, c);
    };
  });
  const again = el.querySelector('[data-again]') as HTMLElement | null;
  if (again)
    again.onclick = () => c.table.restart({ seed: (Date.now() % 100000) + 3, seats: 2, opts: {} });
}

function esc(s: any) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
