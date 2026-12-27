import { esc } from '../esc';
import type { Ctx } from '../app';
import { RANK_TXT, SUIT_TXT, beats, detect, genMoves, hintMoves } from '../../games/doudizhu/engine';
import { sfxBomb, sfxChip, sfxLose, sfxPass, sfxPlay, sfxWin } from '../sfx';
import { recordOnce, recText } from '../record';
import { totLine } from './overbox';

/* 界面照欢乐斗地主摆：自己在下、对手左右、底牌和倍数在顶、出过的牌摆在桌子中间，
   叫分 / 不出用气泡贴在头像边上。出牌规则和锁步同步都在引擎里，这里只管好看、好点。 */

let sel: number[] = [];
let hintAt = 0;
/** 记牌器面板是否展开（记牌器状态不随每次出牌重置，玩家开着就一直开着） */
let showCnt = false;
let lastQid = -1;
/** 上一帧渲染的是哪一局：重开一局 Session 会换新对象，借此清掉选牌等临时状态
 *  （只比 qid 会撞车：新一局的 qid 又从 1 数起） */
let lastSession: any = null;
/** 玩家点「看牌面」关掉结算层后，本局别再自己弹回来 */
let shownOver = false;
/** 桌心那一手：只有真的换手才播入场动画。
 *  托管时每 700ms 重画一次，动画跟着重播，牌永远是半透明的——看起来像坏了 */
let feltKey = '';
/** 上帧的响声状态：靠它比对出「谁刚出牌 / 刚过牌 / 刚叫分 / 刚炸弹 / 刚收局」 */
let sfxPrev = { sess: null as any, qid: -1, trick: '', acts: '', bombs: 0, phase: '', done: false };

const rankOf = (v: any, c: number) => v.rank[c];

/** 叫分参考：把王、2、A、炸弹、三张、连牌折算成一个牌力分，再换算成建议叫几分。
 *  腾讯的叫分提示也是这个思路——不是替玩家决定，而是给一个能对照的数值。 */
function handPower(hand: number[], rank: number[]): { p: number; rec: number; why: string } {
  const rs = hand.map((c) => rank[c]);
  const cnt = new Map<number, number>();
  for (const r of rs) cnt.set(r, (cnt.get(r) || 0) + 1);
  let p = 0;
  const why: string[] = [];
  let big = 0;
  let small = 0;
  let twos = 0;
  let aces = 0;
  let bombs = 0;
  for (const [r, n] of cnt) {
    if (r === 17) big = n;
    else if (r === 16) small = n;
    else if (r === 15) twos += n;
    else if (r === 14) aces += n;
    if (n === 4) bombs++;
  }
  if (big) { p += 4 * big; why.push('大王'); }
  if (small) { p += 3 * small; why.push('小王'); }
  if (twos) { p += 2 * twos; why.push(`${twos}个2`); }
  if (aces) { p += aces; why.push(`${aces}个A`); }
  if (bombs) { p += 3 * bombs; why.push(`${bombs}个炸弹`); }
  // 三张能带牌、能拆成对子，也是这一手的硬度
  let trios = 0;
  for (const [, n] of cnt) if (n === 3) trios++;
  if (trios) { p += trios; why.push(`${trios}组三张`); }
  // 长连牌（>=5 张顺子）能一次走一大把，单独加一点
  const uniq = [...new Set(rs.filter((r) => r <= 14))].sort((a, b) => a - b);
  let run = 1;
  let bestRun = 1;
  for (let i = 1; i < uniq.length; i++) {
    run = uniq[i] === uniq[i - 1] + 1 ? run + 1 : 1;
    if (run > bestRun) bestRun = run;
  }
  if (bestRun >= 5) { p += 2; why.push(`${bestRun}连`); }
  else if (bestRun === 4) { p += 1; }
  // 阈值按 3 人局 17 张牌的实测分布定的：12 分以上才够叫 3 分
  const rec = p >= 12 ? 3 : p >= 8 ? 2 : p >= 5 ? 1 : 0;
  return { p, rec, why: why.join('·') };
}

/** 牌型的中文叫法：选好牌就在按钮上方报出来，不用点了才知道合不合法 */
const PAT_TXT: Record<string, string> = {
  single: '单张',
  pair: '对子',
  trio: '三张',
  trio1: '三带一',
  trio2: '三带二',
  straight: '顺子',
  pairseq: '连对',
  plane: '飞机',
  plane1: '飞机带单',
  plane2: '飞机带对',
  four2: '四带二',
  four2p: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};
const AVATAR = ['🧑', '😺', '🐼', '🦊'];

/** 炸弹 / 王炸全屏特效：欢乐斗地主每炸一次都要炸一下，这里用纯 CSS 做冲击波 */
function bombFx(text: string, times: number) {
  document.querySelectorAll('.bombFx').forEach((n) => n.remove());
  const d = document.createElement('div');
  d.className = 'bombFx';
  d.innerHTML = `<div class="bx"><b>${text}</b><span>第 ${times} 炸 · 倍数翻倍</span></div>`;
  document.body.appendChild(d);
  window.setTimeout(() => d.remove(), 1500);
}

function cardHtml(c: number, v: any, extra = '') {
  const r = v.rank[c];
  const s = v.suit[c];
  const on = sel.includes(c) ? 'sel' : '';
  // 只有自己手里的牌才带 data-cid：桌上的牌点了不该被算进「我选的牌」
  const cid = extra ? '' : ` data-cid="${c}"`;
  if (r >= 16) {
    return `<div class="card joker ${on} ${extra}"${cid}><div class="r">${r === 17 ? '大' : '小'}</div><div class="big">🃏</div><div class="jk">王</div></div>`;
  }
  const red = s === 1 || s === 3;
  return `<div class="card ${red ? 'red' : ''} ${on} ${extra}"${cid}>
    <div class="r">${RANK_TXT[r]}</div><div class="s">${SUIT_TXT[s]}</div><div class="big">${SUIT_TXT[s]}</div></div>`;
}

/** 背面牌：对手剩几张就用几张背牌摞着暗示 */
function backHtml(n: number) {
  return `<span class="backs">${'<i></i>'.repeat(3)}</span>`;
}

/** 一局的钥匙：换局要重置响声状态 */
const askQid = (ask: any, v: any) => (ask ? ask.qid : `p:${v.turn}:${v.phase}`);

function nameOf(c: Ctx, seat: number) {
  const s = c.table.seats[seat];
  return s ? s.name : `座位${seat}`;
}

/** 结算倍数怎么翻上去的，一行写清楚：叫分 × 单位 × 炸弹 × 春天 */
/** 谁加了倍（地主加倍全局翻，农民加倍只翻自己那份） */
const dblBreak = (v: any, c: Ctx) => {
  const parts: string[] = [];
  (v.dbl || []).forEach((x: number, s: number) => {
    if (!x) return;
    const nm = s === c.mySeat ? '你' : c.table.seats[s]?.name || `座位${s}`;
    const lord = s === v.landlord ? '（地主）' : '';
    const ming = v.ming && v.ming[s];
    parts.push(`${nm}${lord}${ming ? '加倍并明牌 ×4' : '加倍 ×2'}`);
  });
  // 理论上明牌必带加倍，这里兜一手：只明牌没加倍的人也单独记一笔
  (v.ming || []).forEach((x: number, s: number) => {
    if (!x || (v.dbl && v.dbl[s])) return;
    const nm = s === c.mySeat ? '你' : c.table.seats[s]?.name || `座位${s}`;
    parts.push(`${nm}${s === v.landlord ? '（地主）' : ''}明牌 ×2`);
  });
  return parts.join(' · ');
};

/** 结算倍数怎么翻上去的：叫分 × 单位 × 炸弹 × 春天，一行写清楚 */
const multBreak = (v: any) => {
  const base = v.mult ?? 1;
  const unit = (v.seats ?? 3) - 1;
  const boom = Math.pow(2, v.bombs || 0);
  // 「每家 1 份」是份数不是倍数，塞进乘法链里会写成 3 × 2 = 3，改成末尾的一句话说明
  const chain = [
    `叫分 ${base}`,
    boom > 1 ? `炸弹 ×${boom}` : '',
    v.spring ? (lwinSpring(v) ? '春天 ×2' : '反春天 ×2') : '',
  ]
    .filter(Boolean)
    .join(' × ');
  return `${chain} = ×${v.finalMult ?? 1}` + (unit > 1 ? `，地主对各 ${unit} 家算一份` : '');
};

const lwinSpring = (v: any) => v.result && v.result.some((r: any) => r.seat === v.landlord && r.score > 0);
const totalMult = (v: any, mySeat: number) => {
  const base = (v.mult ?? 1) * Math.pow(2, v.bombs || 0);
  if (v.phase === 'over') return v.finalMult ?? 1;
  // 加倍/明牌只翻本人那一份；我就是地主时不能把自己的加倍再乘一遍
  const multOf = (s: number) =>
    (v.dbl && s >= 0 && v.dbl[s] ? 2 : 1) * (v.ming && s >= 0 && v.ming[s] ? 2 : 1);
  const li = v.landlord >= 0 ? multOf(v.landlord) : 1;
  const me = v.landlord >= 0 && mySeat === v.landlord ? 1 : multOf(mySeat);
  return base * li * me;
};

/** 一个座位：头像 + 名字 + 剩几张 + 地主帽 + 动作气泡 */
function seatHtml(c: Ctx, v: any, s: number, me: boolean) {
  const st = c.table.seats[s];
  const isL = v.landlord === s;
  const turn = v.turn === s && (v.phase === 'play' || v.phase === 'dbl');
  const act = v.acts ? v.acts[s] : null;
  const bubble = act ? `<span class="bub">${esc(act)}</span>` : '';
  const left = v.counts[s];
  const low = !me && v.phase === 'play' && left > 0 && left <= 2;
  return `<div class="seat ${me ? 'me' : ''} ${turn ? 'turn' : ''} ${isL ? 'lord' : ''}">
    <div class="ava">${AVATAR[s % AVATAR.length]}${
      v.landlord >= 0 ? (isL ? '<b class="crown">地主</b>' : '<b class="crown fm">农民</b>') : ''
    }</div>
    <div class="who">
      <div class="nm">${esc(st?.name || '电脑')}${st?.away ? '<i class="away">断线</i>' : ''}</div>
      <div class="cnt">${
        v.phase === 'bid'
          ? '叫分中'
          : v.phase === 'dbl'
            ? '选加倍'
            : // 只剩一两张时下面那条红色提示已经写了张数，这里再写一遍就是同一个数字两行
              // 加倍标记单独成块：「×2 · 剩 25 张」整串在四人局窄列里会被折成「剩 25 / 张」
              `${v.dbl && v.dbl[s] ? '<i class="x2">×2</i>' : ''}${
                v.ming && v.ming[s] ? '<i class="x2 ming">明牌</i>' : ''
              }${
                low ? '' : `<span class="left">剩 ${left} 张</span>`
              }`
      }</div>${low ? `<div class="warn">只剩 ${left} 张！</div>` : ''}
      ${!me && v.phase !== 'bid' ? backHtml(left) : ''}
    </div>
    ${bubble}
  </div>`;
}

export function renderDdz(el: HTMLElement, c: Ctx) {
  const v = c.view;
  const ask = c.ask;
  const sess = (c.table as any).session;
  if (sess !== lastSession) {
    feltKey = '';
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
  const last = v.last;

  // —— 声音：只在「状态真的变了」的时候响一次，重渲染不重复 ——
  {
    const trickKey = (v.trick || []).map((t: any) => `${t.seat}:${t.cards.length}`).join(',');
    const actsKey = (v.acts || []).join('|');
    // 只在「换了一局」（Session 换对象）时重置。以前按 ask.qid 变化重置，
    // 而每次出牌 ask 都会变，导致 sfxPrev.bombs 一直被拉平到当前值，炸弹那一声和特效永远不触发。
    const sess = (c.table as any).session;
    if (sfxPrev.sess !== sess) {
      sfxPrev = { sess, qid: -1, trick: '', acts: '', bombs: 0, phase: '', done: false };
    }
    sfxPrev.qid = askQid(ask, v);
    if (trickKey !== sfxPrev.trick) {
      // 谁刚把牌甩上桌 —— 炸弹要多一声闷响
      if ((v.bombs || 0) > sfxPrev.bombs) {
        sfxBomb();
        const t0 = (v.trick || []).slice(-1)[0];
        const p0 = t0 ? detect(t0.cards.map((x: number) => v.rank[x])) : null;
        bombFx(p0 && p0.k === 'rocket' ? '王 炸' : '炸 弹', v.bombs || 1);
      }
      else if (trickKey) sfxPlay();
    } else if (actsKey !== sfxPrev.acts) {
      const a: string[] = v.acts || [];
      if (a.some((x) => x === '不出' || x === '要不起')) sfxPass();
      if (a.some((x) => x && /分$/.test(x))) sfxChip();
      if (a.some((x) => x === '加倍')) sfxChip();
    }
    if (v.phase === 'over' && !sfxPrev.done) {
      sfxPrev.done = true;
      const mine = (v.result || []).find((r: any) => r.seat === c.mySeat);
      if (mine) (mine.score > 0 ? sfxWin : sfxLose)();
    }
    sfxPrev.trick = trickKey;
    sfxPrev.acts = actsKey;
    sfxPrev.bombs = v.bombs || 0;
    sfxPrev.phase = v.phase;
  }

  // 对家：从我的下家往回排，左边一个、右边一个（四人时中间再放一个）
  const others: number[] = [];
  for (let k = 1; k < v.seats; k++) others.push((c.mySeat + k) % v.seats);
  const leftSeat = others.length ? others[0] : -1;
  const rightSeat = others.length > 1 ? others[others.length - 1] : -1;
  const midSeat = others.length > 2 ? others[1] : -1;

  const botCards =
    v.bottom && v.bottom.length
      ? v.bottom.map((x: number) => cardHtml(x, v, 'mini')).join('')
      : '<i class="bk"></i><i class="bk"></i><i class="bk"></i>';

  // 这一墩每家出的牌已经在桌心放大显示了，侧边只留一句「不出 / 要不起」，
  // 免得同一手牌在屏幕上下各摆一遍、还要斜眼去找是谁出的
  const trick: { seat: number; cards: number[] }[] = v.trick || [];
  const zone = (seat: number, cls: string) => {
    if (seat < 0) return '';
    const t = trick.find((x) => x.seat === seat);
    if (!t) return `<div class="pz ${cls}"></div>`;
    // 桌心已经放大摆着这一手了，侧边再写一遍牌型就是同一件事说两遍
    if (v.last && v.last.seat === seat) return `<div class="pz ${cls}"></div>`;
    const p = detect(t.cards.map((x: number) => v.rank[x]));
    // 别人之前几手：给一排小牌，能看出他到底打了什么，不然「顺子」两个字等于没说
    const sorted = t.cards
      .slice()
      .sort((a: number, b: number) => v.rank[a] - v.rank[b] || v.suit[a] - v.suit[b]);
    const sn = sorted.length;
    // 侧栏只占屏幕两侧一小条：原来固定 -11px 步进，对子两张只露 6px、看着像一张，
    // 连对/顺子更是糊成一堆。按张数摊步进，牌再多也留得住「几张」这个信息
    const stp = sn > 1 ? Math.min(12, Math.max(4, Math.floor(93 / (sn - 1)))) : 0;
    const small = sorted.map((x: number) => cardHtml(x, v, 'mini')).join('');
    return `<div class="pz ${cls}">
      <div class="plabel">${esc(nameOf(c, seat))}${p ? ` · ${PAT_TXT[p.k] || ''}` : ''}</div>
      <div class="smallc" style="--st:${stp}px">${small}</div>
    </div>`;
  };
  const zonesHtml = `<div class="pzones">
      ${zone(leftSeat, 'l')}${zone(rightSeat, 'r')}${zone(c.mySeat, 'me')}
    </div>`;
  // 手牌：一排摆开，牌多就压得更紧（17 张和 20 张都要塞进一屏）
  const hand: number[] = (v.hand || []).slice().sort((a: number, b: number) => v.rank[a] - v.rank[b] || v.suit[a] - v.suit[b]);
  // 可用宽度按牌桌实际宽度算：以前用 window.innerWidth，#app 只有 560 宽，
  // 横屏/宽窗下会白算出一大片空地，25 张牌明明一行放得下却被折成两排、白占一整行高度
  const avail = Math.max(260, Math.min(520, (el.clientWidth || window.innerWidth || 390) - 28));
  // 单排每张至少露 14px 才算看得清，放得下就一排，放不下才折半
  const oneRow = (hand.length - 1) * 14 + 40 <= avail;
  const perRow = oneRow ? hand.length : Math.ceil(hand.length / 2);
  const rows: number[][] = [];
  for (let i = 0; i < hand.length; i += perRow) rows.push(hand.slice(i, i + perRow));
  const mineHtml = rows
    .map((r) => {
      const n = r.length;
      // 46px 宽的牌 + 步进 → 整排刚好铺满，不滚动也不换行
      const step = n > 1 ? Math.min(32, Math.max(12, Math.floor((avail - 40) / (n - 1)))) : 0;
      const rot = n > 1 ? Math.min(0.34, 6 / (n - 1)) : 0;
      return `<div class="hand" style="--st:${step}px;--n:${n};--rot:${rot.toFixed(3)}deg">${r
        .map((x, i) => {
          const off = i - (n - 1) / 2;
          const dy = Math.min(4, off * off * 0.2);
          return cardHtml(x, v).replace('<div class="card', `<div style="--i:${i};--dy:${dy.toFixed(1)}px" class="card`);
        })
        .join('')}</div>`;
    })
    .join('');

  // 当前选中的牌是什么牌型（选够牌立刻显示，选错也能马上看出来）
  let selPat = '';
  if (sel.length) {
    const p = detect(sel.map((x: number) => v.rank[x]));
    const need = last ? detect(last.cards.map((x: number) => v.rank[x])) : null;
    const isFree = (ask && ask.d && ask.d.free) || (last && last.seat === c.mySeat);
    const ok = !!p && (isFree || beats(need, p));
    selPat = `<div class="selpat ${ok ? 'ok' : 'bad'}">${p ? PAT_TXT[p.k] || '牌型' : '不成牌型'}${
      sel.length ? ` · ${sel.length} 张` : ''
    }${ok ? '' : ' · 压不过上家'}</div>`;
  }

  let actions = '';
  // 叫分阶段的牌力参考条（只在轮到自己叫分时出现）
  const pw = myTurn && ask.t === 'bid' ? handPower(hand, v.rank) : null;
  // 文案在 actions 里可能被改写（别人已叫更高时），所以这里只准备变量，模板里再拼
  let bidTxt = pw ? (pw.rec ? `建议叫 ${pw.rec} 分` : '建议不叫') : '';
  if (myTurn) {
    if (ask.t === 'bid') {
      const high = ask.d.high || 0;
      const opts = [0, 1, 2, 3].filter((x) => x === 0 || x > high);
      let rec: number = pw ? pw.rec : -1;
      // 别人已经叫得比建议分还高，就别再写「建议叫 2 分」了（按钮上根本没有 2 分）
      if (pw && rec > 0 && rec <= high) {
        rec = -1;
        bidTxt = '别人叫得更高，建议放弃';
      }
      actions = opts
        .map((x) =>
          x === 0
            ? `<button class="btn round ghost${rec === 0 ? ' rec' : ''}" data-bid="0">不叫</button>`
            : `<button class="btn round${rec === x ? ' rec' : ''}" data-bid="${x}">${x} 分</button>`,
        )
        .join('');
    } else if (ask.t === 'dbl') {
      // 明牌：手牌亮给所有人看，整局倍数再 ×2，属于「赌一把」的选择，单独一个按钮
      actions = `
        <button class="btn" data-dbl="1">加倍</button>
        <button class="btn ghost" data-dbl="2">加倍并明牌</button>
        <button class="btn ghost" data-dbl="0">不加倍</button>`;
    } else if (ask.t === 'play') {
      const free = ask.d.free;
      const canBeat = free
        ? true
        : genMoves(hand, v.rank).some((m: any) => beats(v.last?.pat ?? null, m.pat));
      actions = `
        <button class="btn ghost" data-hint>提示</button>
        <button class="btn" data-play>出牌</button>
        ${free ? '' : `<button class="btn ghost" data-pass>${canBeat ? '不要' : '要不起'}</button>`}`;
    }
  } else if (
    v.phase === 'over' &&
    c.table.mode !== 'guest' &&
    !shownOver &&
    !document.querySelector('[data-ddzover]')
  ) {
    // 结算层点「看牌面」关掉以后，页面上还得有个地方能开下一局，不然只能退房
    actions = '<button class="btn" data-again>再来一局</button>';
  }

  const tip = !ask
    ? v.phase === 'over'
      ? '本局结束'
      : '等待…'
    : myTurn
      ? ask.t === 'bid'
        ? ask.d.high
          ? `有人叫到 ${ask.d.high} 分，要不要加？`
          : '轮到你叫分'
        : ask.t === 'dbl'
          ? '要不要加倍？'
          : '轮到你出牌'
      : v.phase === 'bid'
        ? `等 ${esc(nameOf(c, ask.seat))} 叫分…`
        : v.phase === 'dbl'
          ? `等 ${esc(nameOf(c, ask.seat))} 选加倍…`
          : `等 ${esc(nameOf(c, ask.seat))} 出牌…`;

  // 记牌器：每个点数「除了我手里，外面还剩几张」
  const RNK = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const lbl = (r: number) =>
    r === 16 ? '小' : r === 17 ? '大' : r === 11 ? 'J' : r === 12 ? 'Q' : r === 13 ? 'K' : r === 14 ? 'A' : r === 15 ? '2' : String(r);
  const myCnt: Record<number, number> = {};
  for (const id of hand) myCnt[v.rank[id]] = (myCnt[v.rank[id]] || 0) + 1;
  const decks = v.decks || 1;
  const cntCells = RNK.map((r) => {
    const total = r >= 16 ? decks : decks * 4;
    const left = Math.max(0, total - ((v.used && v.used[r]) || 0) - (myCnt[r] || 0));
    return `<div class="ccell${left === 0 ? ' zero' : ''}"><span>${lbl(r)}</span><b>${left}</b></div>`;
  }).join('');

  const mult = totalMult(v, c.mySeat);
  el.innerHTML = `<div class="ddz">
    <div class="ddz-top">
      <div class="bot"><span class="tagx">底牌</span><span class="botc">${botCards}</span></div>
      <div class="mult"><b>×${mult}</b><span>底分 ${v.mult ?? 1}${v.bombs ? ` · 炸弹 ${v.bombs}` : ''}</span></div>
      ${
        // 同机轮流是几个人轮着一台手机，托管替谁打都说不清，这个模式不给
        c.table.mode === 'local'
          ? ''
          : `<button class="cntbtn${c.table.tut ? ' on' : ''}" data-tut>${c.table.tut ? '托管中' : '托管'}</button>`
      }
      <button class="cntbtn${showCnt ? ' on' : ''}" data-counter>记牌</button>
    </div>
    ${showCnt ? `<div class="counter">${cntCells}<div class="cnote">数字＝除你手上之外，外面还剩几张</div></div>` : ''}
    <div class="ddz-table">
      <div class="col">${leftSeat >= 0 ? seatHtml(c, v, leftSeat, false) : ''}</div>
      <div class="mid">
        ${midSeat >= 0 ? seatHtml(c, v, midSeat, false) : ''}
        ${midSeat >= 0 ? zone(midSeat, 'top') : ''}
        ${feltHtml(c, v)}
      </div>
      <div class="col">${rightSeat >= 0 ? seatHtml(c, v, rightSeat, false) : ''}</div>
      ${zonesHtml}
    </div>
    <div class="ddz-me">
      ${
        // 别人明牌就把他的牌亮出来（自己明牌本来就在手上，不用重复）
        (v.shown || [])
          .map((h: number[] | null, s: number) =>
            s !== c.mySeat && h && h.length
              ? `<div class="mingstrip"><span class="who">${esc(nameOf(c, s))} 明牌</span><div class="cards">${h
                  .slice()
                  .sort((a: number, b: number) => v.rank[a] - v.rank[b] || v.suit[a] - v.suit[b])
                  .map((x: number) => cardHtml(x, v, 'mini'))
                  .join('')}</div></div>`
              : '',
          )
          .join('')
      }
      ${seatHtml(c, v, c.mySeat, true)}
      ${selPat}
      ${
        pw
          ? `<div class="pwbar"><span class="pnum">牌力 ${pw.p}</span><b>${bidTxt}</b><span class="pwhy">${esc(
              pw.why || '散牌多',
            )}</span></div>`
          : ''
      }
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
  const tb = el.querySelector('[data-tut]') as HTMLElement | null;
  if (tb) tb.onclick = () => c.table.setTut(!c.table.tut);
  const cb = el.querySelector('[data-counter]') as HTMLElement | null;
  if (cb)
    cb.onclick = () => {
      showCnt = !showCnt;
      renderDdz(el, c);
    };
  el.querySelectorAll('[data-bid]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer(Number((n as HTMLElement).dataset.bid));
  });
  el.querySelectorAll('[data-dbl]').forEach((n) => {
    (n as HTMLElement).onclick = () => c.answer(Number((n as HTMLElement).dataset.dbl));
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
      const moves = hintMoves(hand, v.rank, isFree ? null : needPat);
      if (!moves.length) return c.toast('没有能压过的牌');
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
      const dbls = v.dbl || [];
      const liMul = dbls[v.landlord] ? 2 : 1;
      const per = r.seat === v.landlord ? null : (v.finalMult ?? 1) * liMul * (dbls[r.seat] ? 2 : 1);
      const tag = r.seat === v.landlord ? '（地主）' : dbls[r.seat] ? '（加倍）' : '';
      return `<div class="res"><span class="${r.score > 0 ? 'win' : ''}">${esc(nm)}${tag}${
        per ? `<i class="per">×${per}</i>` : ''
      }</span><span class="${r.score > 0 ? 'win' : ''}">${r.score > 0 ? '+' : ''}${r.score}</span></div>`;
    })
    .join('');
  const lwin = v.winner === v.landlord;
  const spring = !!v.spring;
  const mine = v.result.find((r: any) => r.seat === c.mySeat);
  // 战绩：一局只记一次，key 用这一局的种子
  const seed = (c.table.session as any)?.cfg?.seed ?? 0;
  const gid = c.def?.id || `ddz${v.seats}`;
  const rec = mine ? recordOnce(gid, String(seed), mine.score > 0 ? 'w' : mine.score < 0 ? 'l' : 'd') : null;
  const canAgain = c.table.mode !== 'guest';
  const div = document.createElement('div');
  div.className = 'overlay';
  div.dataset.ddzover = '1';
  // 和棋类/麻将统一：结算层都带 data-over，clearOver 与测试脚本认同一套标记
  div.dataset.over = 'ddz';
  // 底部按钮先于结算层渲染出来，这里挂载完就把重复的那个撤掉
  el.querySelector('.actions [data-again]')?.remove();
  div.innerHTML = `<div class="card2 ddzover">
    <div class="verdict ${mine && mine.score > 0 ? 'w' : 'l'}">${
      mine ? (mine.score > 0 ? '你赢了' : '你输了') : '本局结束'
    }</div>
    <div class="osub">${[
      lwin ? '地主胜' : '农民胜',
      v.winner >= 0 ? `${esc(c.table.seats[v.winner]?.name || '')}先出完` : '',
      spring ? (lwinSpring(v) ? '春天 ×2' : '反春天 ×2') : '',
    ]
      .filter(Boolean)
      .join(' · ')}</div>
    ${
      v.spring
        ? `<div class="springbar">${lwinSpring(v) ? '春天' : '反春天'} <b>×2</b><span>${
            lwinSpring(v) ? '农民一张牌都没出' : '地主只出了一手'
          }</span></div>`
        : ''
    }
    <div class="obig"><i>基础</i>×${v.finalMult ?? 1}</div>
    <div class="ofx">${multBreak(v)}${
      v.dbl && v.dbl.some((x: number) => x) ? '<br>' + dblBreak(v, c) : ''
    }</div>
    <div class="orows">${rows}</div>
    ${rec ? `<div class="recrow">${recText(rec)}</div>` : ''}
    ${totLine(c)}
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

/** 桌面中央：本轮有牌就摆牌，本轮收走了就把「上一手」淡显出来 */
/** 桌心：当前压着的那一手放大摆在正中间（谁出的、什么牌型、几张），
 *  旁边三家的牌区只留「不出/要不起」，同一手牌不必在屏上出现两遍。
 *  以前桌心只在没人出牌时写俩字，中间一大块绒面空着，视野重心全跑到边上去了。 */
function feltHtml(c: Ctx, v: any) {
  const last = v.last;
  const k =
    last && last.cards && last.cards.length
      ? `${last.seat}:${last.cards.slice().sort((a: number, b: number) => a - b).join(',')}`
      : 'idle';
  const fresh = k !== feltKey;
  feltKey = k;
  if (last && last.cards && last.cards.length) {
    const nm = last.seat === c.mySeat ? '你' : esc(c.table.seats[last.seat]?.name || `座位${last.seat}`);
    const p = detect(last.cards.map((x: number) => v.rank[x]));
    return `<div class="felt"><div class="playzone live${fresh ? ' fresh' : ''}">
      <div class="plabel">${nm} 出的 · ${p ? PAT_TXT[p.k] || '牌' : '牌'}${
        last.cards.length > 1 ? ` · ${last.cards.length} 张` : ''
      }</div>
      <div class="pcards zd">${last.cards.map((x: number) => cardHtml(x, v, 'zd')).join('')}</div>
    </div></div>`;
  }
  return `<div class="felt"><div class="playzone idle"><div class="plabel">${
    v.phase === 'bid' ? '叫分抢地主' : v.phase === 'dbl' ? '选加倍' : '新的一手'
  }</div></div></div>`;
}

