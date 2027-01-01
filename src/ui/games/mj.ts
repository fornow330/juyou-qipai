import { esc } from '../esc';
import type { Ctx } from '../app';
import { SUITS, fanOf, suitOf, tileName, tingOf } from '../../games/mahjong/engine';
import { pseat } from './seat';
import { sfxClack, sfxHu, sfxLose, sfxPass, sfxStep, sfxWin } from '../sfx';
import { recordOnce, recText } from '../record';
import { shrinkOver, totLine } from './overbox';
import { makeFit } from './fit';

let sel: number[] = [];
let lastQid = -1;
let shownOver = false;
/** 上一帧渲染的是哪一局：重开一局 Session 会换新对象，借此清掉已选牌等临时状态 */
let lastSession: any = null;
/** 刚有人胡牌时在牌桌中间闪一条横幅，几秒后自己消失（不是每帧都重建，靠时间戳控制） */
let huBar = { key: '', until: 0 };
let huBarText = '';
/** 刚碰/杠出来的那一组：亮一下，让玩家看清三张牌被哪组替了 */
let hiMeld = -1;
let hiUntil = 0;
let lastMeldN = 0;

const COLORS = ['#f3e3c2', '#cfe6f5', '#d8f0d0'];
const DIR_TXT = ['下家', '对家', '上家'];

/** 真牌面：麻将这一块 Unicode 自带牌图（🀇 一万 … 🀡 九筒），不用任何图片素材。
 *  字形缺失的机器上会退成豆腐块，所以底下再压一行小字「5筒」，两样总能看到一样。 */
function glyphOf(t: number) {
  const s = suitOf(t);
  const n = ((t % 9) + 9) % 9;
  const base = [0x1f007, 0x1f010, 0x1f019][s] ?? 0x1f007;
  try {
    return String.fromCodePoint(base + n);
  } catch {
    return '';
  }
}

function tileHtml(t: number, cls = '', idx = -1) {
  const s = suitOf(t);
  const di = idx >= 0 ? ` data-i="${idx}"` : '';
  return `<div class="tile ${cls}" data-tile="${t}"${di} style="background:linear-gradient(180deg,#fffdf6,${COLORS[s]})">
    <span class="mg">${glyphOf(t)}</span><span class="mn">${tileName(t)}</span></div>`;
}


/** 牌河那块是 flex:1，但它前后都是固定块，内容一多就把整页撑高：
 *  320×568 上一开局底栏就被顶出屏幕 37px，聊天/规则/静音点不到。
 *  这里按视口算出「留给牌河多少」，给它一个高度上限，超出的部分由 .pl 的 overflow:hidden 收掉。 */
function fitPool(el: HTMLElement) {
  const pool = el.querySelector('.mj-pool') as HTMLElement | null;
  if (!pool) return;
  /* 不去逐块量「别人多高」，直接看这一页溢出多少：溢出的量就是牌河多占的，
   *  让它减掉这么多就行。整块重建时每步都得设一次，量得越少越省（逐块量过一次 5.8ms/步）。 */
  const de = document.documentElement;
  const over = de.scrollHeight - de.clientHeight;
  if (over <= 2) return;
  const h = pool.offsetHeight - over - 6;
  /* 上限记在 #gameroot 的自定义属性上，不写进牌河自己身上：
   *  麻将每走一步整块重建，inline 的 max-height 每步都会丢，于是每步都得重量一次；
   *  写在外层（外层不重建），下一帧就「没溢出」直接早退，稳定态零成本。 */
  if (h > 120) el.style.setProperty('--mj-pool-max', `${Math.floor(h)}px`);
}
const schedulePoolFit = makeFit(fitPool);

export function renderMj(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    lastSession = sess;
    sel = [];
    shownOver = false;
    huBar = { key: '', until: 0 };
    hiMeld = -1;
    hiUntil = 0;
    lastMeldN = 0;
  }
  if (ask && ask.qid !== lastQid) {
    lastQid = ask.qid;
    sel = [];
  }
  const me = c.mySeat;
  const myTurnQ = !!ask && ask.t === 'turn' && ask.seat === me;
  const claimQ = !!ask && ask.t === 'claim' && ask.seat === me;
  const swapQ = !!ask && ask.t === 'swap' && ask.seat === me;
  const queQ = !!ask && ask.t === 'que' && ask.seat === me;

  // 对家
  const opps = [1, 2, 3]
    .map((k) => {
      const s = (me + k) % 4;
      const st = c.table.seats[s];
      const cnt = v.hand && s === me ? v.hand.length : (v.counts ? v.counts[s] : 0);
      const huN = v.huN ? v.huN[s] : 0;
      // 别人碰了什么、杠了什么必须看得见，不然根本算不出还剩几张
      const shown = (v.melds?.[s] || [])
        .map((m: any) => {
          if (m.t === 'angang') return '<span class="mchip dark">暗杠</span>';
          const kind = m.t === 'peng' ? '碰' : '杠';
          return `<span class="mchip">${kind}${tileName(m.tile)}</span>`;
        })
        .join('');
      const meta = `剩 ${cnt} 张${v.missing[s] >= 0 ? ` · 缺${SUITS[v.missing[s]]}` : ''}`;
      return `<div class="pslot">${pseat({
        seat: s,
        name: st?.name || `座位${s}`,
        meta,
        bubble: v.acts ? v.acts[s] : null,
        turn: v.turn === s,
        away: !!st?.away,
        badge: huN ? `胡${huN}` : '',
      })}${shown ? `<div class="mset">${shown}</div>` : ''}</div>`;
    })
    .join('');

  // 牌河：谁的牌堆在谁面前——三个对家挤在上排，我的牌河摊在中间
  const riverOf = (s: number, cls: string) => {
    const st = c.table.seats[s];
    const tiles = (v.discards[s] || [])
      .slice(-30)
      .map((t: number) => tileHtml(t, 'mini'))
      .join('');
    const nm = s === me ? '我' : esc(st?.name || `座位${s}`);
    const hu = v.huN && v.huN[s] ? `<b class="hu">胡${v.huN[s]}</b>` : '';
    // 三家的动作有头像上的气泡，我这边只有牌河这一行，缺了就会「三家都写着已定缺，我自己没写」
    const act = s === me && v.acts ? v.acts[s] : null;
    return `<div class="priver ${cls}">
      <div class="who"><span>${nm}</span>${hu}${act ? `<i class="myact">${esc(act)}</i>` : ''}</div>
      <div class="tiles">${tiles || '<span class="none">还没打牌</span>'}</div>
    </div>`;
  };
  // 胡牌横幅：跟上一帧比多了第几次胡，就报这一条
  const winsAll: any[] = v.wins || [];
  const huKey = `${winsAll.length}`;
  if (winsAll.length && huBar.key !== huKey) {
    const w = winsAll[winsAll.length - 1];
    const who = w.seat === c.mySeat ? '我' : c.table.seats[w.seat]?.name || `座位${w.seat}`;
    const nm = (w.names || []).filter((x: string) => x !== '自摸');
    huBar = { key: huKey, until: Date.now() + 3000 };
    huBarText = `${w.from < 0 ? `${who} 自摸` : `${who} 胡牌`}｜${nm.join('·') || '平胡'}｜${w.points} 分`;
  }
  const showBar = Date.now() < huBar.until && huBarText && v.phase !== 'over';

  // 牌河摆到桌面中央：四个人围着中间那块绒面各占一边，牌墙数字坐正中。
  // 以前三家的牌河挤在最上面一行、我的单独贴在手上，中间空出一大片绒面什么也没有，
  // 弃牌还得分三处看。现在谁打了什么一眼扫完。
  const seatAt = (k: number) => (me + k) % 4;
  const rivers = `<div class="mj-pool">
      <div class="pl up">${riverOf(seatAt(2), 'opp')}</div>
      <div class="pl lf">${riverOf(seatAt(3), 'opp')}</div>
      <div class="pl hub">
        ${showBar ? `<div class="hubar">${esc(huBarText)}</div>` : ''}
        ${
          swapQ
            ? `<div class="swaphint d${v.dir ?? 0}">
                <span class="ar">${['→', '↑', '←'][v.dir ?? 0]}</span>
                <span class="tx">换三张 给${DIR_TXT[v.dir] ?? '下家'}</span>
              </div>`
            : ''
        }
        <div class="mnews">${(v.log || [])
          .slice(-3)
          .reverse()
          .map((t: string) => `<div>${esc(String(t).replace(/^(\d)号/, (m, d) => c.table.seats[+d]?.name || `${d}号`))}</div>`)
          .join('')}</div>
        <div class="wal"><b>${v.wall}</b><span>牌墙剩余</span></div>
      </div>
      <div class="pl rt">${riverOf(seatAt(1), 'opp')}</div>
      <div class="pl dn">${riverOf(me, 'mine')}</div>
    </div>`;

  const meldArr: any[] = v.melds[me] || [];
  // 副露数量比上一帧多，说明刚碰/杠成一组，把它亮出来
  if (meldArr.length > lastMeldN) {
    hiMeld = meldArr.length - 1;
    hiUntil = Date.now() + 2600;
  }
  lastMeldN = meldArr.length;
  const hiOn = Date.now() < hiUntil ? hiMeld : -1;
  const myMelds = meldArr
    .map((m: any, i: number) => {
      const n = m.t === 'peng' ? 3 : 4; // 杠都是 4 张（暗杠/直杠/补杠）
      const kind = m.t === 'peng' ? '碰' : m.t === 'angang' ? '暗杠' : '杠';
      return `<span class="meld${i === hiOn ? ' hi' : ''}" title="${kind}">${Array.from({ length: n }, () =>
        tileHtml(m.tile, 'mini'),
      ).join('')}</span>`;
    })
    .join('');

  const hand: number[] = v.hand || [];
  const drawn = v.turn === me ? v.drawn : -1;

  /* 进张提示：轮到自己出牌时，把「打掉这张之后能听哪几张」算出来。
     血流成河一个人可能胡好几把，听牌是后面还能再胡的依据，比单纯看番值更实用。 */
  const tingMap = new Map<number, number[]>();
  /** 每种打法对应「胡了是几番」（点炮口径，自摸再 +1） */
  const tingFan = new Map<number, number>();
  /** 这种打法剩下几张可胡：0 张就是「死听」，写着但别再当推荐 */
  const tingLeft = new Map<number, number>();
  /** 场上已经露出来的张数：自己手牌 + 四家牌河 + 四家副露。
   *  听口还剩几张比「听什么」更要紧——同一张被碰了三张，听着也是死听。 */
  const seen = new Array(27).fill(0) as number[];
  const leftOf = (t: number) => Math.max(0, 4 - seen[t]);
  if (myTurnQ && hand.length % 3 === 2 && v.missing[me] >= 0) {
    for (const t of hand) seen[t]++;
    for (const row of v.discards || []) for (const t of row) seen[t]++;
    for (const ms of v.melds || [])
      for (const m of ms) seen[m.tile] += m.t === 'peng' ? 3 : 4;
    const melds = v.melds[me] || [];
    const kinds = Array.from(new Set(hand[0] === undefined ? [] : hand));
    const cand: { k: number; outs: number[]; left: number; fan: number }[] = [];
    for (const k of kinds) {
      if (suitOf(k) === v.missing[me]) continue;
      // 打掉一张剩 3n+1 张，才是 tingOf 认的「听牌形」
      const h2 = hand.slice();
      h2.splice(h2.indexOf(k), 1);
      const outs = tingOf(h2, melds, v.missing[me]);
      if (!outs.length) continue;
      // 这张马上要打出去，就不能再算成「场上已见」——不然打 k 听 k 会少算一张
      seen[k]--;
      const left = outs.reduce((a, t) => a + leftOf(t), 0);
      seen[k]++;
      // 每种听口胡了是几番：点炮算（自摸另 +1 番，这里只作强弱参考）
      let fan = 0;
      for (const t of outs) {
        const f = fanOf(h2, melds, false, false, false, t).fan;
        if (f > fan) fan = f;
      }
      cand.push({ k, outs, left, fan });
    }
    // 听得多的排前面：实战里就是在比「哪张打完听口最宽」
    cand
      .sort((a, b) => b.left - a.left || a.outs.length - b.outs.length)
      .forEach((x) => {
        tingMap.set(x.k, x.outs);
        tingFan.set(x.k, x.fan);
        tingLeft.set(x.k, x.left);
      });
  }
  const queNow = v.missing[me] >= 0 ? v.missing[me] : -1;
  // 手牌按牌面排序显示，但选择记的是原始下标，所以三张一样的牌能各选各的
  const idxHand = hand.map((t, i) => [t, i] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  // 刚摸到的那张单独摆到最右、中间留一道缝：不然 14 张一字排开，根本认不出哪张是新摸的。
  // 注意引擎摸完牌会 sort()，所以 hand 最后一项不一定是刚摸的，得按牌值找排在最后的那张。
  let dKey = -1;
  if (drawn >= 0) {
    for (let k = idxHand.length - 1; k >= 0; k--)
      if (idxHand[k][0] === drawn) {
        dKey = idxHand[k][1];
        break;
      }
  }
  const isDrawnLast = dKey >= 0;
  const order = isDrawnLast
    ? idxHand.filter(([, i]) => i !== dKey).concat(idxHand.filter(([, i]) => i === dKey))
    : idxHand;
  const handHtml = order
    .map(([t, i], k) =>
      (isDrawnLast && k === order.length - 1 && order.length > 1 ? '<span class="gap"></span>' : '') +
      tileHtml(
        t,
        [
          swapQ && sel.includes(i) ? 'sel' : '',
          queNow >= 0 && suitOf(t) === queNow ? 'que' : '',
          tingMap.has(t) ? 'ting' : '',
        ]
          .filter(Boolean)
          .join(' '),
        i,
      ),
    )
    .join('');
  // 13/14 张时牌要窄一点，不然最后一张会被挤到屏幕外
  const tight = idxHand.length > 12 ? ' tight' : '';

  // 结算层要早于底部按钮生成，否则「再来一局」会和结算层里那个重复出现一帧
  if (v.phase === 'over' && !shownOver) {
    shownOver = true;
    overlay(c, v);
  }

  let actions = '';
  if (swapQ) {
    actions = `<button class="btn" data-swap>换这三张${sel.length ? `（${sel.length}/3）` : ''}</button>`;
  } else if (queQ) {
    actions = [0, 1, 2]
      .map((s) => `<button class="btn" data-que="${s}">缺${SUITS[s]}（${hand.filter((t) => suitOf(t) === s).length}张）</button>`)
      .join('');
  } else if (myTurnQ) {
    const canHu = ask.d?.canHu;
    // 血流成河：胡过的牌手还能摸、打、再胡，但不能碰杠了，杠按钮不该再给
    const huDone = (v.huN?.[me] || 0) > 0;
    const gangList: number[] = [];
    const cnt: Record<number, number> = {};
    for (const t of hand) cnt[t] = (cnt[t] || 0) + 1;
    // 牌墙空了不能杠（杠要补一张），按钮也别给
    for (const t of Object.keys(cnt))
      if (!huDone && cnt[+t] === 4 && v.wall > 0 && Math.floor(+t / 9) !== v.missing[me]) gangList.push(+t);
    // 补杠：碰过的牌手里还有一张
    const buList = (huDone ? [] : v.melds[me] || [])
      .filter((m: any) => m.t === 'peng' && cnt[m.tile] >= 1 && v.wall > 0)
      .map((m: any) => m.tile);
    actions = `
      ${canHu ? '<button class="btn" data-hu>胡</button>' : ''}
      ${gangList.map((t) => `<button class="btn ghost" data-gang="${t}">暗杠 ${tileName(t)}</button>`).join('')}
      ${buList.map((t: number) => `<button class="btn ghost" data-bugang="${t}">补杠 ${tileName(t)}</button>`).join('')}
      ${
        tingMap.size
          ? `<div class="tingrow"><b>打这张能听</b>${Array.from(tingMap.entries())
              .slice(0, 4)
              .map(
                ([k, l]) =>
                  `<span class="tg" data-disc="${k}" data-left="${tingLeft.get(k) ?? 0}" title="${
                    tingLeft.get(k) ? '点一下直接打这张' : '这几张牌已经没了（死听）'
                  }">打${tileName(k)} → 听 ${l
                    .map((x) => `${tileName(x)}<i>剩${leftOf(x)}</i>`)
                    .join(' ')} · <em>${
                    (tingLeft.get(k) ?? 0) === 0 ? '死听' : `${tingFan.get(k) || 1}番`
                  }</em></span>`,
              )
              .join('')}${
              tingMap.size > 4 ? `<span class="tg more">还有 ${tingMap.size - 4} 种打法</span>` : ''
            }</div>`
          : '<span class="logline">点一张牌打出去</span>'
      }`;
  } else if (claimQ) {
    const d = ask.d || {};
    actions = `
      ${d.canHu ? '<button class="btn" data-claim="hu">胡</button>' : ''}
      ${d.canGang ? '<button class="btn ghost" data-claim="gang">杠</button>' : ''}
      ${d.canPeng ? '<button class="btn ghost" data-claim="peng">碰</button>' : ''}
      <button class="btn ghost" data-claim="pass">过</button>`;
  } else if (v.phase === 'over' && c.table.mode !== 'guest' && !document.querySelector('[data-mjover]')) {
    // 结算层开着的时候它自己就有「再来一局」，底下再摆一个会重复；
    // 关掉结算层（shownOver 复位并触发一次重画）之后这个按钮才出现
    // 结算层「看看牌」关掉之后，页面上也要能开下一局
    actions = '<button class="btn" data-again>再来一局</button>';
  }

  const tip = v.phase === 'over'
    ? '本局结束'
    : !ask
    ? '等待…'
    : swapQ
      ? `换三张（换给${DIR_TXT[v.dir] ?? '下家'}）：选 3 张同一花色（已选 ${sel.length}/3${sel.length ? '：' + sel.map((i) => tileName(hand[i])).join(' ') : ''}）`
      : queQ
        ? '定缺：选一门打完再胡'
        : claimQ
          ? ask.d && ask.d.rob
            ? `${esc((ask.d.from != null && c.table.seats[ask.d.from]?.name) || '有人')} 补杠 ${ask.d.tile != null ? tileName(ask.d.tile) : '一张牌'}，你可以抢杠胡`
            : `${esc((ask.d && ask.d.from != null && c.table.seats[ask.d.from]?.name) || '别人')} 打出 ${ask.d && ask.d.tile != null ? tileName(ask.d.tile) : '一张牌'}，要胡/碰/杠吗？`
          : myTurnQ
          ? `轮到你${drawn >= 0 ? `（摸到 ${tileName(drawn)}）` : ''}${
              queNow >= 0 && hand.some((t) => suitOf(t) === queNow) ? `，先打${SUITS[queNow]}` : ''
            }`
          : `等 ${esc(c.table.seats[ask.seat]?.name || '')}…`;

  {
    // 麻将：打牌轻、碰杠脆、胡牌亮；胡了几次就响几次
    const st = ((c.table.session && c.table.session.state) || {}) as any;
    const wins = (v.wins || []).length;
    const melds = (v.melds || []).reduce((a: number, ms: any[]) => a + ms.length, 0);
    const dis = (v.discards || []).reduce((a: number, row: any[]) => a + row.length, 0);
    sfxStep('mj:hu', `hu${wins}`, (prev) => {
      if (prev === undefined || wins === 0) return;
      sfxHu();
    });
    sfxStep('mj:meld', `md${melds}`, (prev) => {
      if (prev === undefined) return;
      sfxClack();
    });
    sfxStep('mj:dis', `d${dis}`, (prev) => {
      if (prev === undefined) return;
      sfxPass();
    });
    if (v.phase === 'over') {
      sfxStep('mj:over', `o${(v.scores || []).join(',')}`, (prev) => {
        if (prev === undefined) return;
        const me = v.scores[v.seat] ?? 0;
        (me > 0 ? sfxWin : sfxLose)();
      });
    }
  }
  el.innerHTML = `<div class="tablewrap">
    <div class="opps mj-opps">${opps}</div>
    <div class="mj">
      ${rivers}
      <div class="melds">${myMelds}</div>
      ${
        v.ting && v.ting.length && v.phase === 'play'
          ? `<div class="tingbar"><span class="tb">听</span>${v.ting
              .map((t: number) => tileHtml(t, 'mini tin'))
              .join('')}<span class="tbt">等这几张就能胡</span></div>`
          : ''
      }
      <div class="myrow${tight}">${handHtml}</div>
      <div class="tip">${tip}${v.missing[me] >= 0 ? ` · 我缺${SUITS[v.missing[me]]}` : ''}${
        // 听的牌已经在手牌上方的角标里列出来了，这里不再重复一遍
        ''
      }${v.ting && v.ting.length === 0 && v.phase === 'play' && hand.length % 3 === 1 ? ' · 未听' : ''}${v.lastDiscard ? ` · ${esc(c.table.seats[v.lastDiscard.seat]?.name || '')} 打 ${tileName(v.lastDiscard.tile)}` : ''} · 牌墙 ${v.wall}</div>
      <div class="actions">${actions}</div>
    </div>
  </div>`;

  el.querySelectorAll('.myrow [data-tile]').forEach((n) => {
    const el2 = n as HTMLElement;
    const t = Number(el2.dataset.tile);
    const i = Number(el2.dataset.i);
    el2.onclick = () => {
      if (swapQ) {
        if (sel.includes(i)) sel = sel.filter((x) => x !== i);
        else if (sel.length >= 3) c.toast('只能换 3 张');
        else if (sel.length === 0 || suitOf(hand[sel[0]]) === suitOf(hand[i])) sel.push(i);
        else c.toast('三张要同一花色');
        renderMj(el, c);
        return;
      }
      if (myTurnQ) {
        const que = v.missing[me];
        if (que >= 0 && suitOf(t) !== que && hand.some((x) => suitOf(x) === que)) {
          c.toast(`定缺后要先打完${SUITS[que]}`);
          return;
        }
        c.answer({ a: 'discard', t });
        return;
      }
    };
  });
  // 听牌行直接点就打出：省得在十四张里找同一张
  el.querySelectorAll('[data-disc]').forEach((n) => {
    (n as HTMLElement).onclick = () => {
      const t = Number((n as HTMLElement).dataset.disc);
      const que = v.missing[me];
      if (que >= 0 && suitOf(t) !== que && hand.some((x) => suitOf(x) === que)) {
        c.toast(`定缺后要先打完${SUITS[que]}`);
        return;
      }
      c.answer({ a: 'discard', t });
    };
  });
  const sw = el.querySelector('[data-swap]') as HTMLElement | null;
  if (sw)
    sw.onclick = () => {
      if (sel.length !== 3) return c.toast('选 3 张同一花色');
      const a = sel.map((i) => hand[i]);
      sel = [];
      c.answer(a);
    };
  el.querySelectorAll('[data-que]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer(Number((n as HTMLElement).dataset.que));
  });
  const hu = el.querySelector('[data-hu]') as HTMLElement | null;
  if (hu) hu.onclick = () => c.answer({ a: 'hu' });
  el.querySelectorAll('[data-gang]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer({ a: 'gang', t: Number((n as HTMLElement).dataset.gang) });
  });
  el.querySelectorAll('[data-bugang]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer({ a: 'bugang', t: Number((n as HTMLElement).dataset.bugang) });
  });
  el.querySelectorAll('[data-claim]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer({ a: (n as HTMLElement).dataset.claim });
  });
  const again0 = el.querySelector('[data-again]') as HTMLElement | null;
  if (again0)
    again0.onclick = () => {
      sel = [];
      shownOver = false;
      document.querySelectorAll('[data-mjover]').forEach((n) => n.remove());
      c.table.restart({ seed: (Date.now() % 100000) + 13, seats: 4, opts: {} });
    };

  if (v.phase !== 'over') {
    // 重开一局（或换桌）后清掉上一局的结算层，并且一定要放开「本局已弹过」的锁：
    // 收起结算层是把它从页面上删掉，DOM 里就查不到了，以前靠 DOM 判断会漏复位，
    // 结果退出再开一局打到结束，结算层再也不出来了
    const old = document.querySelector('[data-mjover]');
    if (old) old.remove();
    shownOver = false;
  }
  if (hiOn >= 0 && !(renderMj as any)._hiT) {
    // 到点自己把高亮摘掉，不必等下一次摸打
    (renderMj as any)._hiT = 1;
    setTimeout(() => {
      (renderMj as any)._hiT = 0;
      el.querySelectorAll('.melds .meld.hi').forEach((n) => n.classList.remove('hi'));
    }, Math.max(0, hiUntil - Date.now()) + 30);
  }
  if (showBar && !(renderMj as any)._t) {
    // 到点后主动重画一次，把横幅撤掉（否则得等下一次摸打才消失）
    (renderMj as any)._t = 1;
    setTimeout(() => {
      (renderMj as any)._t = 0;
      const tb = document.querySelector('.mj .hubar');
      if (tb) tb.remove();
    }, Math.max(0, huBar.until - Date.now()) + 30);
  }  // 牌河按剩余空间定高：每步整块重建，inline 上限会丢，交给下一帧重新算
  schedulePoolFit(el);
}

function overlay(c: Ctx, v: any) {
  const rows = [0, 1, 2, 3]
    .slice()
    .sort((a, b) => v.scores[b] - v.scores[a])
    .map((s) => {
      const w = v.wins.filter((x: any) => x.seat === s);
      return `<div class="res"><span class="${v.scores[s] > 0 ? 'win' : ''}">${esc(c.table.seats[s]?.name || `座位${s}`)}${w.length ? `（胡${w.length}次）` : ''}</span><span>${v.scores[s] > 0 ? '+' : ''}${v.scores[s]}</span></div>`;
    })
    .join('');
  const wins = v.wins
    .map((w: any, i: number) => {
      const win = esc(c.table.seats[w.seat]?.name || `座位${w.seat}`);
      const from = esc(c.table.seats[w.from]?.name || '');
      const names = (w.names || []).filter((x: string) => x !== '自摸').join('·');
      const items: { name: string; add: number }[] = w.items || [];
      const detail = items.length
        ? items.map((it) => `<div class="fl"><span>${esc(it.name)}</span><span>+${it.add}</span></div>`).join('') +
          `<div class="fl sum"><span>合计</span><span>${w.fan} 番</span></div>` +
          `<div class="fnote">2^(${w.fan}-1) = ${w.points} 分${w.points >= 32 ? '（封顶 32）' : ''}</div>`
        : '';
      return `<div class="winrow" data-fi="${i}">
        <div class="winhd">${w.from < 0 ? `${win} 自摸` : `${from} 点炮 → ${win}`}${names ? ` · ${names}` : ''}<b>${w.points} 分</b><span class="arr">▾</span></div>
        ${detail ? `<div class="fanlist">${detail}</div>` : ''}
      </div>`;
    })
    .join('');
  // 杠分、收局的花猪/未听牌赔付都不在上面每条胡牌里，单独列出来，账才对得上。
  // 同一个人同一类收多笔（两家都没听牌）要合并，不然会出现两行一模一样的「收查大叫 +2」
  // 收和赔都要列：只列「收」，输家那 -20 分就成了无头账，玩家会以为结算算错了
  // 一笔交易（收一头、赔几头）按 gid 认成一组，写成「谁 收杠 +6（我 2 · 电脑1 2 · 电脑3 2）」。
  // 早先只按「谁+种类」汇总，三个杠的赔款会揉成一行「我 赔杠 -6」，
  // 跟「电脑1 收杠 +6 / 电脑2 收杠 +2 / 电脑3 收杠 +2」摆在一起，玩家怎么加都对不上。
  const deals = new Map<number, { seat: number; kind: string; d: number; payers: { seat: number; d: number }[] }>();
  type Deal = { seat: number; kind: string; d: number; payers: { seat: number; d: number }[] };
  const agg = new Map<string, number>();
  /* 引擎 v0.7.79 起把查大叫那笔写在 ledger.why 的「查大叫」里（早先叫「未听牌」），
     这里只认旧词的话，收局最重的一笔赔分在「收赔账」里整个不见，玩家只看到总分变了、
     明细里找不到出处。两个词都认，旧的整局日志重放也还能认出账。 */
  const kindOf = (w: string) =>
    /杠/.test(w) ? '杠' : /花猪/.test(w) ? '花猪' : /查大叫|未听牌/.test(w) ? '查大叫' : '';
  for (const l of v.ledger || []) {
    const kind = kindOf(l.why);
    if (!kind) continue;
    if (typeof l.gid === 'number') {
      const g: Deal = deals.get(l.gid) || { seat: l.seat, kind, d: 0, payers: [] };
      if (l.d > 0) {
        g.seat = l.seat;
        g.d += l.d;
      } else {
        g.payers.push({ seat: l.seat, d: l.d });
      }
      deals.set(l.gid, g);
    } else {
      const k = `${l.seat}|${kind}|${l.d > 0 ? 1 : -1}`;
      agg.set(k, (agg.get(k) || 0) + l.d);
    }
  }
  // 自己的行一律写「我」：联机房主座位名就是「房主」，明细里看着像第三个人
  const who = (seat: number) => esc(seat === c.mySeat ? '我' : c.table.seats[seat]?.name || `座位${seat}`);
  const dealLines = [...deals.values()]
    .filter((g) => g.d > 0)
    .map((g) => {
      const names = g.payers.map((p) => `${who(p.seat)} ${-p.d}`).join(' · ');
      return `<div class="chatline">${who(g.seat)} 收${g.kind} +${g.d}${names ? `（${names}）` : ''}</div>`;
    })
    .join('');
  const extraLines =
    dealLines +
    [...agg]
      .map(([k, d]) => {
        const [seat, kind, sign] = k.split('|');
        const verb = sign === '1' ? `收${kind}` : `赔${kind}`;
        return `<div class="chatline">${who(Number(seat))} ${verb} ${d > 0 ? '+' : ''}${d}</div>`;
      })
      .join('');
  document.querySelectorAll('[data-mjover]').forEach((n) => n.remove());
  const div = document.createElement('div');
  div.className = 'overlay';
  div.dataset.mjover = '1';
  // 和棋类共用「一局结束」的收店口径：clearOver 能一把撤掉，测试也认得出这是结算层
  div.dataset.over = 'majiang';
  const seed = (c.table.session as any)?.cfg?.seed ?? 0;
  const myScore = v.scores[c.mySeat] ?? 0;
  const rec = recordOnce(c.def?.id || 'majiang', String(seed), myScore > 0 ? 'w' : myScore < 0 ? 'l' : 'd');
  div.innerHTML = `<div class="card2 ${myScore > 0 ? 'won' : 'lost'}">
    <h2>本局结束</h2>
    <div class="recrow">${recText(rec)}${v.reason ? ` · ${esc(v.reason)}` : ''}</div>
    ${totLine(c)}
    <div class="ovrows">${rows}</div>
    <div class="ovextra">${
      extraLines ? `<div class="chatline hd">收赔账（杠分 / 花猪 / 查大叫）</div>${extraLines}` : ''
    }${wins || '<div class="sub">本局没人胡牌</div>'}</div>
    <div class="obtns">
      ${c.table.mode !== 'guest' ? '<button class="btn" data-again>再来一局</button>' : '<div class="sub">等房主开下一局</div>'}
      <button class="btn ghost sm" data-close>看看牌</button>
    </div>
  </div>`;
  document.body.appendChild(div);
  div.onclick = (e) => {
    const t = e.target as HTMLElement;
    if (t.hasAttribute('data-again')) {
      div.remove();
      shownOver = false;
      c.table.restart({ seed: (Date.now() % 100000) + 13, seats: 4, opts: {} });
    } else if (t.closest('.winhd')) {
      const row = t.closest('.winrow') as HTMLElement;
      if (row) row.classList.toggle('open');
    } else if (t.hasAttribute('data-close') || t === div) {
      // 收起而不是删掉：牌面要看，「再来一局 / 等房主」得留在右下角
      shrinkOver(div, c.table.mode !== 'guest');
      // shownOver 保持 true：关掉结算层只是收起它，不是要在下一帧重新弹出来
      c.table.emit();
    }
  };
}

