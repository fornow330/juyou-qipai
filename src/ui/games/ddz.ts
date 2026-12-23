import type { Ctx } from '../app';
import { RANK_TXT, SUIT_TXT, beats, detect, genMoves } from '../../games/doudizhu/engine';

let sel: number[] = [];
let hintAt = 0;
let lastQid = -1;
/** 上一帧渲染的是哪一局：重开一局 Session 会换新对象，借此清掉选牌等临时状态
 *  （只比 qid 会撞车：新一局的 qid 又从 1 数起） */
let lastSession: any = null;
/** 玩家点「看牌面」关掉结算层后，本局别再自己弹回来 */
let shownOver = false;

const rankOf = (v: any, c: number) => v.rank[c];

function cardHtml(c: number, v: any, extra = '') {
  const r = v.rank[c];
  const s = v.suit[c];
  const on = sel.includes(c) ? 'sel' : '';
  // 只有自己手里的牌才带 data-cid：桌上的牌点了不该被算进「我选的牌」
  const cid = extra ? '' : ` data-cid="${c}"`;
  if (r >= 16) {
    return `<div class="card joker ${on} ${extra}"${cid}><div class="r">${r === 17 ? '大' : '小'}王</div><div class="big">🃏</div></div>`;
  }
  const red = s === 1 || s === 3;
  return `<div class="card ${red ? 'red' : ''} ${on} ${extra}"${cid}>
    <div class="r">${RANK_TXT[r]}</div><div class="s">${SUIT_TXT[s]}</div><div class="big">${SUIT_TXT[s]}</div></div>`;
}

function nameOf(c: Ctx, seat: number) {
  const s = c.table.seats[seat];
  return s ? s.name : `座位${seat}`;
}

const lwinSpring = (v: any) => v.result && v.result.some((r: any) => r.seat === v.landlord && r.score > 0);

export function renderDdz(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    // 新的一局：把上一局的选牌、提示游标、结算层状态全清掉
    lastSession = sess;
    sel = [];
    hintAt = 0;
    shownOver = false;
  }
  if (ask && ask.qid !== lastQid) {
    lastQid = ask.qid;
    sel = [];
    hintAt = 0;
  }
  const myTurn = !!ask && ask.seat === c.mySeat;
  const others = [];
  for (let s = 0; s < v.seats; s++) if (s !== c.mySeat) others.push(s);

  const oppHtml = others
    .map((s) => {
      const turn = v.turn === s && v.phase === 'play';
      const left = v.counts[s];
      const isL = v.landlord === s;
      const st = c.table.seats[s];
      return `<div class="opp ${turn ? 'turn' : ''}">
        ${isL ? '<span class="landlord">地主</span>' : ''}
        <div class="nm">${esc(st?.name || '电脑')}</div>
        <div class="meta">${v.phase === 'bid' ? '叫分中' : `剩 ${left} 张`}${st?.away ? ' · 断线' : ''}</div>
      </div>`;
    })
    .join('');

  const last = v.last;
  const lastHtml = last
    ? `<div style="display:flex;align-items:flex-end;justify-content:center;flex-wrap:wrap">
        <span class="logline" style="margin-right:8px">${esc(nameOf(c, last.seat))}：</span>
        ${last.cards.map((x: number) => cardHtml(x, v, 'mini')).join('')}
      </div>`
    : `<div class="logline">${v.phase === 'bid' ? '叫分抢地主' : '新的一手'}</div>`;

  const bottomHtml =
    v.bottom && v.phase !== 'bid'
      ? `<div style="display:flex;gap:2px;justify-content:center;opacity:.95">${v.bottom.map((x: number) => cardHtml(x, v, 'mini')).join('')}</div>`
      : '';

  let mineHtml = '';
  let actions = '';
  const hand: number[] = (v.hand || []).slice().sort((a: number, b: number) => v.rank[a] - v.rank[b] || v.suit[a] - v.suit[b]);
  // 手牌多的时候按每排最多 11 张分排（两副牌地主 33 张，两排会挤出屏幕）
  const per = Math.max(9, Math.ceil(hand.length / Math.ceil(hand.length / 11)));
  const rows: number[][] = [];
  for (let i = 0; i < hand.length; i += per) rows.push(hand.slice(i, i + per));
  mineHtml = rows.map((r) => `<div class="hand">${r.map((x) => cardHtml(x, v)).join('')}</div>`).join('');

  if (myTurn) {
    if (ask.t === 'bid') {
      const high = ask.d.high || 0;
      const opts = [0, 1, 2, 3].filter((x) => x === 0 || x > high);
      actions = opts
        .map((x) =>
          x === 0
            ? `<button class="btn ghost" data-bid="0">不叫</button>`
            : `<button class="btn" data-bid="${x}">${x} 分</button>`,
        )
        .join('');
    } else if (ask.t === 'play') {
      const free = ask.d.free;
      const need = last ? detect(last.cards.map((x: number) => rankOf(v, x))) : null;
      actions = `
        <button class="btn ghost" data-hint>提示</button>
        <button class="btn" data-play>出牌</button>
        ${free ? '' : '<button class="btn ghost" data-pass>不要</button>'}`;
    }
  } else if (v.phase === 'over' && c.table.mode !== 'guest') {
    // 结算层点「看牌面」关掉以后，页面上还得有个地方能开下一局，不然只能退房
    actions = '<button class="btn" data-again>再来一局</button>';
  }

  const tip = !ask
    ? v.phase === 'over'
      ? '本局结束'
      : '等待…'
    : myTurn
      ? ask.t === 'bid'
        ? '轮到你叫分'
        : '出牌'
      : v.phase === 'bid'
        ? `等待 ${esc(nameOf(c, ask.seat))} 叫分…`
        : `等待 ${esc(nameOf(c, ask.seat))} 出牌…`;

  el.innerHTML = `<div class="tablewrap">
    <div class="opps">${oppHtml}</div>
    <div class="center">${bottomHtml}${lastHtml}
      <div class="logline">倍数 ×${v.phase === 'over' ? (v.finalMult ?? 1) : (v.mult ?? 1) * Math.pow(2, v.bombs || 0)}${
        v.phase === 'over'
          ? v.finalMult > (v.mult ?? 1) * Math.pow(2, v.bombs || 0)
            ? lwinSpring(v)
              ? '（春天翻倍）'
              : '（反春天翻倍）'
            : ''
          : v.bombs
            ? `（${v.mult ?? 1} 底 × 炸弹 2^${v.bombs}）`
            : ''
      }</div>
    </div>
    <div class="mine">
      <div class="tip">${tip}</div>
      ${mineHtml}
      <div class="actions">${actions}</div>
    </div>
  </div>`;

  el.querySelectorAll('[data-cid]').forEach((n) => {
    (n as HTMLElement).onclick = () => {
      const id = Number((n as HTMLElement).dataset.cid);
      if (sel.includes(id)) sel = sel.filter((x) => x !== id);
      else sel.push(id);
      renderDdz(el, c);
    };
  });
  el.querySelectorAll('[data-bid]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer(Number((n as HTMLElement).dataset.bid));
  });
  const pb = el.querySelector('[data-play]') as HTMLElement | null;
  if (pb)
    pb.onclick = () => {
      if (!sel.length) return c.toast('先选牌');
      const pat = detect(sel.map((x) => rankOf(v, x)));
      const needPat = last ? detect(last.cards.map((x: number) => rankOf(v, x))) : null;
      const isFree = ask.d.free || (last && last.seat === c.mySeat);
      if (!pat) return c.toast('不是合法牌型');
      if (!isFree && !beats(needPat, pat)) return c.toast('压不过上家');
      const send = sel.slice();
      sel = [];
      c.answer(send);
    };
  const hb = el.querySelector('[data-hint]') as HTMLElement | null;
  if (hb)
    hb.onclick = () => {
      const needPat = last ? detect(last.cards.map((x: number) => rankOf(v, x))) : null;
      const isFree = ask.d.free || (last && last.seat === c.mySeat);
      let moves = genMoves(hand, v.rank);
      if (!isFree) moves = moves.filter((m) => beats(needPat, m.pat));
      if (!moves.length) return c.toast('没有能压过的牌');
      moves.sort((a, b) => a.pat.main - b.pat.main || a.pat.n - b.pat.n);
      sel = moves[hintAt++ % moves.length].cards;
      renderDdz(el, c);
    };
  const pass = el.querySelector('[data-pass]') as HTMLElement | null;
  if (pass)
    pass.onclick = () => {
      sel = [];
      c.answer([]);
    };
  const again0 = el.querySelector('[data-again]') as HTMLElement | null;
  if (again0)
    again0.onclick = () => {
      sel = [];
      shownOver = false;
      el.querySelectorAll('[data-ddzover]').forEach((n) => n.remove());
      c.table.restart({ seed: (Date.now() % 100000) + 7, seats: c.table.seats.length, opts: {} });
    };

  if (v.phase !== 'over') {
    // 有人重开了一局，别把上一局的结算层留在屏幕上
    document.querySelectorAll('[data-ddzover]').forEach((n) => n.remove());
    shownOver = false;
  }
  if (v.phase === 'over' && v.result && !shownOver) {
    shownOver = true;
    overlay(el, c, v);
  }
}

function overlay(el: HTMLElement, c: Ctx, v: any) {
  if (document.querySelector('[data-ddzover]')) return;
  const rows = v.result
    .slice()
    .sort((a: any, b: any) => b.score - a.score)
    .map((r: any) => {
      const nm = c.table.seats[r.seat]?.name || `座位${r.seat}`;
      return `<div class="res"><span class="${r.score > 0 ? 'win' : ''}">${esc(nm)}${v.landlord === r.seat ? '（地主）' : ''}</span><span>${r.score > 0 ? '+' : ''}${r.score}</span></div>`;
    })
    .join('');
  const canAgain = c.table.mode !== 'guest';
  const div = document.createElement('div');
  div.className = 'overlay';
  div.dataset.ddzover = '1';
  div.innerHTML = `<div class="card2">
    <h2>${(() => {
      const mine = v.result.find((r: any) => r.seat === c.mySeat);
      if (!mine) return '本局结束';
      return mine.score > 0 ? '你赢了' : mine.score < 0 ? '你输了' : '本局结束';
    })()}</h2>
    <div>${v.winner >= 0 ? `${esc(c.table.seats[v.winner]?.name || '')} 先出完` : ''}</div>
    <div style="margin:10px 0">${rows}</div>
    ${canAgain ? '<button class="btn" data-again>再来一局</button>' : '<div class="sub">等房主开下一局</div>'}
    <div style="height:10px"></div>
    <button class="btn ghost sm" data-close>看牌面</button>
  </div>`;
  document.body.appendChild(div);
  div.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-again')) {
      div.remove();
      shownOver = false;
      c.table.restart({ seed: (Date.now() % 100000) + 7, seats: c.table.seats.length, opts: {} });
    } else if (t.hasAttribute('data-close') || t === div) {
      // 只是关掉看看牌面：本局别再自动弹回来
      div.remove();
    }
  };
}

function esc(s: any) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
