/* 三款棋牌共用的座位条：圆头像 + 昵称 + 一行小字 + 动作气泡 + 轮到的金圈。
   斗地主那张桌子自己有更细的一套（底牌/倍数/背牌），这里给麻将、象棋、军棋用。 */

const AVATAR = ['🧑', '😺', '🐼', '🦊'];

export interface SeatOpts {
  name: string;
  /** 头像右下角的小标记，比如「地主」「红方」 */
  tag?: string;
  /** 昵称下面那一行：剩几张 / 剩几子 / 缺什么 */
  meta?: string;
  /** 动作气泡：碰、杠、胡、过、已换三张…… */
  bubble?: string | null;
  turn?: boolean;
  away?: boolean;
  me?: boolean;
  /** 座位号，决定用哪个头像 */
  seat: number;
  /** 头像上方右侧额外挂的角标（例如「胡 2 次」） */
  badge?: string;
}

export function pseat(o: SeatOpts): string {
  return `<div class="pseat ${o.me ? 'me' : ''} ${o.turn ? 'turn' : ''}">
    <div class="ava">${AVATAR[Math.abs(o.seat) % AVATAR.length]}${o.tag ? `<b class="ptag">${esc(o.tag)}</b>` : ''}</div>
    <div class="who">
      <div class="nm">${esc(o.name)}${o.away ? '<i class="away">断线</i>' : ''}${o.badge ? `<em class="badge">${esc(o.badge)}</em>` : ''}</div>
      ${o.meta ? `<div class="cnt">${esc(o.meta)}</div>` : ''}
    </div>
    ${o.bubble ? `<span class="bub">${esc(o.bubble)}</span>` : ''}
  </div>`;
}

function esc(s: any) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
