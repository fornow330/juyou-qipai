import { newSeed } from '../core/seed';
import { esc } from './esc';
import { Table, allGames, defById, myName, newId, TURN_MS, readHostSaved, clearHostSaved, type Seat } from '../net/table';
import type { GameDef } from '../core/session';
import { renderDdz } from './games/ddz';
import { renderXq } from './games/xq';
import { renderJq } from './games/jq';
import { renderMj } from './games/mj';
import { isMuted, setMuted, unlockAudio } from './sfx';
import { recBadge } from './record';

const ICONS: Record<string, string> = { ddz3: '🃏', ddz4: '🃏', xiangqi: '♟', junqi: '🎖', majiang: '🀄' };

/* 「上次进过的房间」：手机锁屏、切后台回来页面被系统回收重载是很常见的，
   以前只能重新问房主房间码。记下来之后首页直接给一颗「回到房间」，
   点进去走的就是正常的加入流程（客人靠整局日志重放，局面不会丢）。 */
const LAST_ROOM_KEY = 'qipai.lastRoom.v1';
/** 刷新前留下的时间戳：拿到就说明是「刚刷新」，房主可以按原局面自动接回 */
const RESUME_HINT = 'qipai.resumeHint.v1';
/** 此刻正待在房间里：刷新页面（误触、地址栏回退、系统回收后还原）时靠它自动回房。
 *  存 sessionStorage：刷新保留，主动离开要清，新开标签页不该自动跳进别人的房间 */
const IN_ROOM_KEY = 'qipai.inRoom.v1';

function readInRoom(): { code: string; game: string } | null {
  try {
    const j = JSON.parse(sessionStorage.getItem(IN_ROOM_KEY) || 'null');
    if (!j || typeof j.code !== 'string' || !/^\d{4}$/.test(j.code)) return null;
    return { code: j.code, game: String(j.game || '') };
  } catch {
    return null;
  }
}

function setInRoom(code: string, game: string) {
  try {
    sessionStorage.setItem(IN_ROOM_KEY, JSON.stringify({ code, game }));
  } catch {}
}

function clearInRoom() {
  try {
    sessionStorage.removeItem(IN_ROOM_KEY);
  } catch {}
}
const LAST_ROOM_TTL = 12 * 3600 * 1000;

function readLastRoom(): { code: string; game: string; at: number } | null {
  try {
    const j = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) || 'null');
    if (!j || typeof j.code !== 'string' || !/^\d{4}$/.test(j.code)) return null;
    // 过了 12 小时就别再提：房间早散了，提示只会让人白等一场
    if (Date.now() - (Number(j.at) || 0) > LAST_ROOM_TTL) return null;
    return { code: j.code, game: String(j.game || ''), at: Number(j.at) || 0 };
  } catch {
    return null;
  }
}

function saveLastRoom(code: string, game: string) {
  try {
    localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ code, game, at: Date.now() }));
  } catch {}
}

/** 只有「坏掉的正是这条记录」才清，免得手输一个错误房号把有效记录也擦掉 */
function clearLastRoom(code: string) {
  try {
    const j = JSON.parse(localStorage.getItem(LAST_ROOM_KEY) || 'null');
    if (j && j.code === code) localStorage.removeItem(LAST_ROOM_KEY);
  } catch {}
}

export interface Ctx {
  table: Table;
  view: any;
  ask: any;
  mySeat: number;
  def: GameDef;
  answer(p: any): void;
  toast(msg: string): void;
}

export class App {
  root: HTMLElement;
  table: Table | null = null;
  def: GameDef | null = null;
  name = myName() || '';
  screen: 'home' | 'room' | 'game' = 'home';
  code = '';
  busy = false;
  toastMsg = '';
  /** 聊天看过多少条，用来显示未读数 */
  private seenChat = 0;
  private off: (() => void) | null = null;
  private toastTimer: any = null;
  private clockTimer: any = null;
  private resizeTimer: any = null;
  /** 上一次整页画的游戏 id：同款游戏才走局部重绘 */
  private lastGame = '';

  constructor(root: HTMLElement) {
    this.root = root;
  }

  /** 转屏 / 地址栏收起 / 分屏拖动之后，靠宽高吃东西的布局（军棋棋盘、手牌分排）要重新算一遍 */
  private onResize = () => {
    if (this.resizeTimer) return;
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if (this.table) this.render();
    }, 160);
  };

  boot() {
    (window as any).__qipai = this;
    this.render();
    // 刚刷新回来，人本来就在房间里：别让他自己再找一遍房间码，直接接回去。
    // 房主那边有自己的「继续当房主」按钮（要按原局面重建），不能以客人身份去挤自己的房间
    const back = readInRoom();
    if (back && !readHostSaved()) {
      setTimeout(() => {
        if (this.screen !== 'home' || this.table) return;
        // 先把房间码记上：否则进房后顶栏会先空一帧「房间」，看着像没进对房间
        this.code = back.code;
        this.doJoin(back.code, 2).then(() => {
          if (this.table) this.toast('已回到房间');
        });
      }, 350);
    }
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    // 刷新/关页面不算「解散房间」：房主那侧有存档能接回来，客人也还在重连，
    // 这里要是喊一句「房主离开了房间」，客人就直接放弃了
    /* 房主手滑下拉刷新、或者手机把页面回收了：这一局已经开局，按原局面直接建回来，
       省得每次都要自己再点一次「继续当房主」。只认 6 秒内的刷新 —— 提示放在
       sessionStorage 里，关掉标签页就没了，第二天打开不会莫名其妙回到旧牌桌。 */
    const hint = Number(sessionStorage.getItem(RESUME_HINT) || 0);
    sessionStorage.removeItem(RESUME_HINT);
    if (hint && Date.now() - hint < 6000) {
      const hs = readHostSaved();
      if (hs && hs.cfg) {
        setTimeout(() => {
          if (this.screen !== 'home' || this.table) return;
          this.action('resume', document.body);
        }, 400);
      }
    }
    const markRefresh = () => {
      try {
        sessionStorage.setItem(RESUME_HINT, String(Date.now()));
      } catch {
        /* 无痕模式没有 sessionStorage，刷新后只是不自动接回，不影响别的 */
      }
    };
    // 手机上把页面切后台、被系统回收时只会走 pagehide，不会走 beforeunload，
    // 两个都记一下；pagehide 这侧不 leave，连接留着等回来
    window.addEventListener('pagehide', markRefresh);
    window.addEventListener('beforeunload', () => {
      markRefresh();
      this.table?.leave(true);
    });
  }

  /** 挂上一张桌子：桌子自己知道玩什么时把 def 同步给界面 */
  attach(t: Table) {
    /* 首页那张卡片点开会弹「单机练习 / 创建房间」浮层；这时候在下面填了房间码点「加入」，
       浮层不会自己关（它只认自己的按钮），一进房就盖在房间页/牌桌上，还能被误点成单机。
       挂上桌子时统一把浮层收掉。 */
    document.querySelectorAll('.sheet').forEach((n) => n.remove());
    this.off?.();
    this.off = t.on(() => {
      if (t.def) this.def = t.def;
      this.render();
    });
    this.table = t;
    if (t.def) this.def = t.def;
  }

  toast(msg: string) {
    this.toastMsg = msg;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMsg = '';
      this.render();
    }, 2200);
    this.render();
  }

  /* ---------------- 首页 ---------------- */

  home() {
    const games = dedupeGames();
    const last = readLastRoom();
    const hs = readHostSaved();
    const host = hs
      ? { code: hs.code, game: defById(hs.gameId)?.name || '', steps: hs.cfg ? hs.log.length : 0 }
      : null;
    /* 横屏手机（844×390 这类）竖向列表要滚三百多像素，「加入房间」被推到屏外，
       所以分成左右两栏：左边只放游戏卡（两列网格），右边房间码/房主/上次。 */
    return `
      <div class="homes">
      <div class="hmain">
      <p class="sub">斗地主 · 四人斗地主 · 军棋 · 象棋 · 血流成河换三张。朋友各用自己的手机，同一局锁步联机。</p>
      <div class="grid">
        ${games
          .map(
            (g) => `
          <button class="gamecard" data-act="pick" data-id="${g.id}">
            <span class="ic">${ICONS[g.id] || '🎲'}</span>
            <span>
              <span class="nm">${g.name}</span>
              <span class="ds">${g.desc} · ${g.min === g.max ? `${g.min} 人` : `${g.min}–${g.max} 人`}</span>
              ${recBadge(g.id) ? `<i class="rc">战绩 ${recBadge(g.id)}</i>` : ''}
            </span>
          </button>`,
          )
          .join('')}
      </div>
      </div>
      <div class="hside">
      ${
        host
          ? `<div class="panel" style="margin-top:14px"><div class="row">
              <span class="tag" style="color:var(--accent);font-size:12px">房主</span>
              <span style="flex:1;min-width:0;font-size:14px">${host.code}${host.game ? ` · ${esc(host.game)}` : ''}${host.steps ? ` · ${host.steps} 步` : ' · 还没开局'}</span>
              <button class="btn sm" data-act="resume">继续当房主</button>
            </div></div>`
          : ''
      }
      ${
        last
          ? `<div class="panel" style="margin-top:14px"><div class="row">
              <span class="tag" style="color:var(--muted);font-size:12px">上次</span>
              <span style="flex:1;min-width:0;font-size:14px">${last.code}${last.game ? ` · ${esc(last.game)}` : ''}</span>
              <button class="btn sm" data-act="rejoin">回到房间</button>
            </div></div>`
          : ''
      }
      <div class="panel" style="margin-top:14px">
        <div class="row">
          <input class="txt" id="join-code" inputmode="numeric" maxlength="4" placeholder="输入 4 位房间码" />
          <button class="btn" data-act="join">加入</button>
        </div>
        <div class="row" style="margin-top:10px">
          <input class="txt" id="my-name" maxlength="8" placeholder="你的名字" value="${esc(this.name)}" />
          <button class="btn ghost" data-act="rules">规则 / 联机</button>
        </div>
      </div>
      </div>
      <div class="footer">锁步联机：只发你点的那一下，网络慢也不容易掉步</div>
      </div>`;
  }

  /* ---------------- 房间 ---------------- */

  room() {
    const t = this.table!;
    const def = this.def;
    if (!def)
      return `<div class="h1">正在进房…</div><p class="sub">${t.error ? esc(t.error) : '正在等房主回话，稍等一下'}</p>
        <div class="actions"><button class="btn ghost" data-act="leave">退出</button></div>`;
    const isHost = t.mode === 'host';
    const seats: Seat[] = t.seats;
    const cells: string[] = [];
    for (let i = 0; i < def.max; i++) {
      const s = seats[i];
      if (!s) {
        cells.push(`<div class="seat empty" data-act="${isHost ? 'addbot' : ''}">${isHost ? '＋ 加电脑' : '空位'}</div>`);
      } else {
        const me = t.mode === 'guest' ? i === t.mySeat : s.id === t.id;
        cells.push(`<div class="seat ${me ? 'me' : ''}">
          <div><b>${esc(s.name)}</b> ${i === 0 && s.name !== '房主' ? '<span class="tag">房主</span>' : ''}</div>
          <div class="tag">${s.ai ? '电脑' : me ? '你' : s.away ? '断线中' : '在线'}</div>
        </div>`);
      }
    }
    const canStart = seats.filter((s) => !s.ai).length >= 1;
    /* 横屏手机上 #app 默认还按 560 宽居中，四个座位只能排成 3+1 两行，
       底部聊天栏被顶到屏外。包一层 roompage，横屏时单独放宽到全宽。 */
    return `
      <div class="roompage">
      ${t.error ? `<div class="errbar">${esc(t.error)}<button class="btn sm" data-act="home">回首页</button></div>` : ''}
      <div class="h1">${def.name}</div>
      <p class="sub">${def.desc}</p>
      <div class="panel">
        <div class="row">
          <span class="tag" style="color:var(--muted);font-size:12px">房间码</span>
          <span class="code" style="flex:1">${esc(t.hostCode || this.code || '----')}</span>
          <button class="btn sm ghost" data-act="copy">复制</button>
        </div>
        <div class="seats" style="margin-top:12px">${cells.join('')}</div>
        <div class="row" style="margin-top:14px">
          ${
            isHost
              ? `<button class="btn" data-act="start" ${canStart ? '' : 'disabled'}>开始游戏</button>
                 <button class="btn ghost" data-act="fill">电脑补满</button>`
              : `<span class="tag">等房主开始…</span>`
          }
          <span style="flex:1"></span>
          <button class="btn ghost sm" data-act="leave">退出</button>
        </div>
      </div>
      <div class="panel" style="margin-top:12px">
        <div class="chatline">把房间码告诉朋友，他在自己手机上输入就能进来；空着的座位由电脑补上。</div>
      </div>
      ${this.chatBtn()}
      </div>`;
  }

  /* ---------------- 牌桌 ---------------- */

  game() {
    const t = this.table!;
    const def = this.def!;
    const s = t.session!;
    const mySeat = t.mode === 'guest' ? t.mySeat : t.mode === 'local' ? t.actingSeat() : t.mySeat;
    const ctx: Ctx = {
      table: t,
      view: def.view(s.state, mySeat),
      ask: s.ask,
      mySeat,
      def,
      answer: (p: any) => t.answer(p),
      toast: (m: string) => this.toast(m),
    };
    return `
      <div class="top" style="padding:6px 2px">
        <span class="brand">${def.name}</span>
        ${t.mode !== 'solo' && t.mode !== 'local' ? `<span class="pill">房间 ${esc(t.hostCode || this.code)}</span>` : '<span class="pill">单机</span>'}
        <span class="spacer"></span>
        ${
          t.rounds > 0 && t.total.length
            ? `<span class="pill tot">累计 ${(t.total[t.mySeat] || 0) > 0 ? '+' : ''}${t.total[t.mySeat] || 0} · ${t.rounds} 局</span>`
            : ''
        }
        <span class="pill${t.mode === 'guest' && !t.connected ? ' warn' : ''}" data-act="net">${t.mode === 'guest' ? (t.connected ? '在线' : '重连中') : t.mode === 'host' ? '房主' : '本机'}${t.rtt != null && (t.mode !== 'guest' || t.connected) ? ` · ${t.rtt}ms` : ''}</span>
        ${t.mode === 'host' || t.mode === 'guest' ? '<span class="pill clock" data-clock hidden></span>' : ''}
        <button class="btn sm ghost" data-act="leave">退出</button>
      </div>
      ${t.error ? `<div class="errbar">${esc(t.error)}<button class="btn sm" data-act="home">回首页</button></div>` : ''}
      <div id="gameroot" style="flex:1;display:flex;flex-direction:column;min-height:0;overflow:hidden"></div>
      ${this.chatBtn()}`;
  }

  chatBtn() {
    const t = this.table;
    const n = t ? Math.max(0, t.chat.length - this.seenChat) : 0;
    return `<div class="actions" style="padding-top:6px">
      <button class="btn sm ghost" data-act="chat">💬 聊天${n ? ` (${n})` : ''}</button>
      <button class="btn sm ghost" data-act="rules">规则</button>
      <button class="btn sm ghost" data-act="mute" title="开关音效">${isMuted() ? '🔇' : '🔊'}</button>
    </div>`;
  }

  /* ---------------- 渲染 ---------------- */

  render() {
    const t = this.table;
    if (t && t.session && !this.def) return;
    if (t && t.session) this.screen = 'game';
    else if (t) this.screen = 'room';
    else this.screen = 'home';

    /* 游戏屏局部重绘：以前每走一步都靠 this.root.innerHTML 整页重建，棋盘连同
       页头、主容器一起拆了重搭，军棋一步 8ms 里有大半花在这上面，也让玩法内部
       的「按格 diff」永远等不到第二次机会（容器每步都是新的）。
       只要还是同一款游戏、骨架还在，就只重画 #gameroot。 */
    if (this.screen === 'game' && t) {
      const ge = this.root.querySelector('#gameroot') as HTMLElement | null;
      if (ge && this.lastGame && this.lastGame === (t.def?.id || this.def?.id || '')) {
        this.paintGame(t, ge);
        this.syncChrome(t);
        this.syncToast();
        this.startClock();
        return;
      }
    }

    let body = '';
    if (this.screen === 'home') body = this.home();
    else if (this.screen === 'room') body = this.room();
    else body = this.game();

    // 整页重建会把输入框内容清掉：先把用户在首页打的名字/房间码记下来，重建后填回去
    const keep: Record<string, string> = {};
    for (const id of ['join-code', 'my-name']) {
      const inp = this.root.querySelector('#' + id) as HTMLInputElement | null;
      if (inp && inp.value) keep[id] = inp.value;
    }
    const focused = document.activeElement && (document.activeElement as HTMLElement).id;

    this.root.innerHTML = `
      ${this.screen === 'game' ? '' : `<div class="top"><span class="brand">小羽棋牌</span><span class="spacer"></span><span class="pill">${this.busy ? '连接中…' : '好友局'}</span></div>`}
      <main>${body}</main>
      ${this.toastMsg ? `<div class="toast">${esc(this.toastMsg)}</div>` : ''}`;

    for (const id of Object.keys(keep)) {
      const inp = this.root.querySelector('#' + id) as HTMLInputElement | null;
      if (inp) inp.value = keep[id];
    }
    if (focused) {
      const f = this.root.querySelector('#' + focused) as HTMLInputElement | null;
      if (f) {
        f.focus();
        const n = f.value.length;
        try {
          f.setSelectionRange(n, n);
        } catch {}
      }
    }

    if (this.screen === 'game' && t) {
      const el = this.root.querySelector('#gameroot') as HTMLElement | null;
      if (el) this.paintGame(t, el);
    }
    this.lastGame = this.screen === 'game' ? this.def?.id || '' : '';
    this.bind();
    this.startClock();
  }

  /** 把当前局面画进 #gameroot。不碰页头和主容器，所以每步重绘可以复用它 */
  private paintGame(t: Table, el: HTMLElement) {
    const def = this.def!;
    const mySeat = t.mode === 'guest' ? t.mySeat : t.mode === 'local' ? t.actingSeat() : t.mySeat;
    const ctx: Ctx = {
      table: t,
      view: def.view(t.session!.state, mySeat),
      ask: t.session!.ask,
      mySeat,
      def,
      answer: (p: any) => t.answer(p),
      toast: (m: string) => this.toast(m),
    };
    const render = def.id.startsWith('ddz') ? renderDdz : def.id === 'xiangqi' ? renderXq : def.id === 'junqi' ? renderJq : renderMj;
    render(el, ctx);
  }

  /** #gameroot 之外那几块（底栏按钮、错误条）也得跟着更新：
   *  聊天未读计数写在按钮文案里，只重画棋盘的话它会一直停在进桌时的数字。 */
  private syncChrome(t: Table) {
    /* 页头那颗连线 pill 也得跟着改：以前只同步底栏和错误条，客人这边断线后
       页头永远停在「在线」（实测房主关页 90 秒还显示在线），玩家完全看不出发生了什么事。 */
    const net = this.root.querySelector('.pill[data-act="net"]') as HTMLElement | null;
    if (net) {
      const txt =
        t.mode === 'guest' ? (t.connected ? '在线' : '重连中') : t.mode === 'host' ? '房主' : '本机';
      // 断了还挂着上次的延迟数字看着像没断，断线时就不报 ms
      const showRtt = t.rtt != null && (t.mode !== 'guest' || t.connected);
      const full = txt + (showRtt ? ` · ${t.rtt}ms` : '');
      if (net.textContent !== full) net.textContent = full;
      net.classList.toggle('warn', t.mode === 'guest' && !t.connected);
    }
    /* 本桌累计那颗「累计 +12 · 2 局」也只在整个页面重画时才会算出来：
       进桌时 rounds 还是 0，所以这颗 pill 从来不会自己出现，打完两局页头也一直是空的。
       桌上有成绩就补一颗出来（插在连线 pill 前面，和整页模板同位置），分数变了就改字。 */
    const top = this.root.querySelector('.top');
    const netEl = this.root.querySelector('.pill[data-act="net"]') as HTMLElement | null;
    if (top && netEl) {
      let tot = top.querySelector('.pill.tot') as HTMLElement | null;
      if (t.rounds > 0 && t.total.length) {
        const mine = t.total[t.mySeat] || 0;
        const txt = `累计 ${mine > 0 ? '+' : ''}${mine} · ${t.rounds} 局`;
        if (!tot) {
          tot = document.createElement('span');
          tot.className = 'pill tot';
          netEl.insertAdjacentElement('beforebegin', tot);
        }
        if (tot.textContent !== txt) tot.textContent = txt;
      } else {
        tot?.remove();
      }
    }
    const act = this.root.querySelector('main > .actions');
    if (act) act.outerHTML = this.chatBtn();
    const eb = this.root.querySelector('.errbar');
    if (t.error) {
      const h = `<div class="errbar">${esc(t.error)}<button class="btn sm" data-act="home">回首页</button></div>`;
      if (!eb) this.root.querySelector('#gameroot')?.insertAdjacentHTML('beforebegin', h);
      else if (eb.textContent !== `${t.error}回首页`) eb.outerHTML = h;
    } else {
      eb?.remove();
    }
    this.bind();
  }

  /** 局部重绘时 toast 不在整页模板里了，单独补一个节点 */
  private syncToast() {
    const cur = this.root.querySelector('.toast') as HTMLElement | null;
    if (!this.toastMsg) {
      cur?.remove();
      return;
    }
    if (cur) {
      if (cur.textContent !== this.toastMsg) cur.textContent = this.toastMsg;
      return;
    }
    const d = document.createElement('div');
    d.className = 'toast';
    d.textContent = this.toastMsg;
    this.root.appendChild(d);
  }

  bind() {
    this.root.querySelectorAll('[data-act]').forEach((n) => {
      const el = n as HTMLElement;
      el.onclick = (ev) => {
        ev.stopPropagation();
        const act = el.dataset.act!;
        this.action(act, el);
      };
    });
  }

  /** 加入房间（手输和「回到房间」共用一条路，别写两份） */
  private async doJoin(code: string, left = 0): Promise<void> {
    if (!/^\d{4}$/.test(code)) return this.toast('请输入 4 位房间码');
    this.saveName();
    this.busy = true;
    this.render();
    // 加入走的是这条独立路径（不经过 attach），浮层要在这里收：首页卡片点开的那张选玩法
    // 浮层不会自己关，一进房就盖在房间页/牌桌上，还能被误点成「单机练习」把刚进的房间踢掉
    document.querySelectorAll('.sheet').forEach((n) => n.remove());
    const t = new Table(null, [], null, 'guest');
    this.off?.();
    this.off = t.on(() => {
      if (t.def) this.def = t.def;
      this.render();
    });
    this.table = t;
    try {
      await t.joinRoom(code, this.name || '玩家');
      this.code = code;
      if (t.def) this.def = t.def;
      saveLastRoom(code, t.def?.name || '');
      setInRoom(code, t.def?.name || '');
      this.toast('已进房间，等房主开始');
    } catch (e: any) {
      this.off?.();
      this.off = null;
      this.table = null;
      // 桌子本体也要收掉：只清 this.table 的话，它自己那套「断开 2.5 秒后重连」
      // 还会在后台一直跑，人已经回首页了，它偷偷连上再 emit 也没人接
      t.leave();
      const msg = e?.message || '连接失败';
      // 「回到房间」最常见的失败不是房主散了，而是自己刚关掉的那个标签页在房主那边
      // 还挂着「断线中」（房主得等心跳超时才会判掉，这段延迟躲不过）。
      // 这种时候先等一等再试，别一上来就把有效记录清掉。
      // 「找不到这个房间」也可能是房主刚把房间接回来（PeerJS 那边同一个房间码
      // 要等旧连接释放才认，中间有几秒真空），这种也值得再等几拍
      if (left > 0 && /房间已满|找不到这个房间/.test(msg)) {
        this.toast(/房间已满/.test(msg) ? '正在等你原来的座位空出来…' : '正在等房间接回来…');
        await new Promise((r) => setTimeout(r, 5000));
        return await this.doJoin(code, left - 1);
      }
      // 真的连不上：房主已经散了，这条「回到房间」就不该再挂着
      clearLastRoom(code);
      // sessionStorage 里那份「我还在房间里」也要一起清：不清的话下次刷新又照着这个
      // 已经不存在的房间码去挤，白白等十几秒；更难办的是 4 位房间码会被别人的新房间
      // 复用，到时候会一声不响地钻进陌生人的房间
      const stale = readInRoom();
      if (stale && stale.code === code) clearInRoom();
      this.toast(msg);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async action(act: string, el: HTMLElement) {
    switch (act) {
      case 'pick': {
        const g = defById(el.dataset.id!);
        if (!g) return;
        this.pickGame(g);
        break;
      }
      case 'join': {
        const code = (this.root.querySelector('#join-code') as HTMLInputElement)?.value.trim() || '';
        await this.doJoin(code);
        break;
      }
      case 'resume': {
        const hs = readHostSaved();
        if (!hs) return this.toast('上次的房间已经不在了');
        const g = defById(hs.gameId);
        if (!g) return this.toast('这个玩法的房间接不回来了');
        this.def = g;
        this.saveName();
        this.busy = true;
        this.render();
        // 客人此刻都不在线，先按「断线中」摆着：他们回来按 id 认座，换了标签页就走顶替，
        // 一直没人回来则由电脑代打到有人接手
        const seats: Seat[] = hs.seats.map((s) => ({ ...s, away: !s.ai }));
        const t = new Table(g, seats, null, 'host');
        t.hostCode = hs.code;
        this.attach(t);
        this.code = hs.code;
        try {
          await t.resumeRoom(hs.code, hs.cfg, hs.log);
          setInRoom(hs.code, g.name);
          this.toast(hs.cfg ? `房间 ${hs.code} 接回来了` : `房间 ${hs.code} 已重开`);
        } catch (e: any) {
          this.off?.();
          this.off = null;
          this.table = null;
          t.leave();
          this.toast(e?.message || '房间接不回来，检查网络');
        } finally {
          this.busy = false;
          this.render();
        }
        break;
      }
      case 'rejoin': {
        const l = readLastRoom();
        if (!l) return this.toast('上次的房间已经不在了');
        await this.doJoin(l.code, 6);
        break;
      }
      case 'solo': {
        const g = this.def!;
        this.saveName();
        const seats: Seat[] = [{ id: newId(), name: this.name || '我', ai: false, away: false }];
        for (let i = 1; i < g.min; i++) seats.push({ id: 'ai' + i, name: `电脑${i}`, ai: true, away: false });
        const t = new Table(g, seats, { seed: newSeed(), seats: seats.length, opts: {} }, 'solo');
        this.attach(t);
        this.render();
        break;
      }
      case 'host': {
        const g = this.def!;
        this.saveName();
        const code = String(1000 + Math.floor(Math.random() * 9000));
        const seats: Seat[] = [{ id: newId(), name: this.name || '房主', ai: false, away: false }];
        const t = new Table(g, seats, null, 'host');
        t.hostCode = code;
        this.attach(t);
        this.code = code;
        this.busy = true;
        this.render();
        try {
          await t.hostRoom(code);
          setInRoom(code, g.name);
          this.toast(`房间 ${code} 已开好`);
        } catch (e: any) {
          // 开房失败：把刚挂上的监听摘掉，不然每失败一次就多留一个监听和一张桌子
          this.off?.();
          this.off = null;
          this.table = null;
          this.toast(e?.message || '开房失败，检查网络');
        } finally {
          this.busy = false;
          this.render();
        }
        break;
      }
      case 'addbot': {
        const t = this.table!;
        const max = this.def!.max;
        if (t.seats.length >= max) return this.toast('最多这么多人了');
        let i = t.seats.length;
        t.setSeats([...t.seats, { id: 'ai' + Date.now(), name: `电脑${i}`, ai: true, away: false }]);
        break;
      }
      case 'fill': {
        const t = this.table!;
        const max = this.def!.max;
        const seats = t.seats.slice();
        while (seats.length < max) seats.push({ id: 'ai' + Date.now() + seats.length, name: `电脑${seats.length}`, ai: true, away: false });
        t.setSeats(seats);
        break;
      }
      case 'start': {
        const t = this.table!;
        const g = this.def!;
        const seats = t.seats.slice();
        while (seats.length < g.min) seats.push({ id: 'ai' + Date.now() + seats.length, name: `电脑${seats.length}`, ai: true, away: false });
        if (seats.length !== g.max) seats.length = g.max;
        for (let i = 0; i < seats.length; i++) if (!seats[i]) seats[i] = { id: 'ai' + i + Date.now(), name: `电脑${i}`, ai: true, away: false };
        t.setSeats(seats);
        t.start({ seed: newSeed(), seats: seats.length, opts: {} });
        break;
      }
      case 'copy': {
        try {
          await navigator.clipboard.writeText(this.table?.hostCode || this.code);
          this.toast('房间码已复制');
        } catch {
          this.toast('复制失败，手动记一下');
        }
        break;
      }
      case 'leave': {
        this.leaveTable();
        break;
      }
      case 'home': {
        this.leaveTable();
        break;
      }
      case 'chat':
        this.openChat();
        break;
      case 'rules':
        this.openRules(this.table?.def?.id);
        break;
      case 'mute':
        setMuted(!isMuted());
        this.render();
        this.toast(isMuted() ? '已静音' : '音效已开');
        break;
      case 'net':
        this.toast(this.netInfo());
        break;
    }
  }

  pickGame(g: GameDef) {
    this.def = g;
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.innerHTML = `<div class="inner">
      <h3>${g.name}</h3>
      <p class="sub">${g.desc} · ${g.max} 个座位</p>
      <div class="grid">
        <button class="btn" data-x="solo">单机练习（电脑补满）</button>
        <button class="btn ghost" data-x="host">创建房间（给朋友房间码）</button>
      </div>
      <div class="footer">朋友那边用首页的「加入」输入房间码</div>
      <div style="height:6px"></div>
      <button class="btn ghost sm" data-x="close">先看看别的玩法</button>
    </div>`;
    document.body.appendChild(sheet);
    sheet.onclick = (e) => {
      const x = (e.target as HTMLElement).dataset?.x;
      if (x === 'close') {
        sheet.remove();
        return;
      }
      if (x) {
        sheet.remove();
        if (x === 'solo') this.action('solo', document.body);
        if (x === 'host') this.action('host', document.body);
      } else if (e.target === sheet) sheet.remove();
    };
  }

  saveName() {
    const el = this.root.querySelector('#my-name') as HTMLInputElement | null;
    if (el) {
      this.name = [...el.value.replace(/[<>&"'`\\]/g, '').trim()].slice(0, 8).join('');
      localStorage.setItem('qipai.name', this.name);
    }
  }

  leaveTable() {
    clearInRoom();
    this.stopClock();
    // 结算层和各弹层是挂在 body 上的，不属于 #app：退出时不清，
    // 回到首页还挂着一条「再来一局」（点它等于叫一个已经退掉的桌子重开）
    document.querySelectorAll('.overlay, .sheet').forEach((n) => n.remove());
    // 房主主动退出才算真的散房：存档就是给「误刷新」留的后路，主动走人不该再挂着一条
    if (this.table?.mode === 'host' && this.table.hostCode) clearHostSaved(this.table.hostCode);
    this.table?.leave();
    this.off?.();
    this.off = null;
    this.table = null;
    this.screen = 'home';
    this.render();
  }

  /** 联机时显示「还剩几秒」：40 秒到点会由电脑按最保守的一步替你走，
   *  以前一点提示都没有，牌自己被打出去，看着就像 bug。这里只改一个小标签，不整页重绘。 */
  private startClock() {
    this.stopClock();
    const t = this.table;
    if (!t || this.screen !== 'game' || (t.mode !== 'host' && t.mode !== 'guest')) return;
    const draw = () => {
      const el = this.root.querySelector('[data-clock]') as HTMLElement | null;
      const s = t.session;
      if (!el) {
        this.stopClock();
        return;
      }
      if (!s || !s.ask || s.over) {
        el.hidden = true;
        return;
      }
      // 客人这边断线了，牌桌上却还挂着「⏳ 房主 1s」：这个倒计时谁也等不到，
      // 客人只会以为还有时间，一直干等到放弃提示。断线时直接告诉他是在等重连。
      if (t.mode === 'guest' && !t.connected) {
        el.hidden = false;
        el.textContent = '⏳ 房主断线，正在重连';
        el.classList.add('warn');
        return;
      }
      const left = Math.ceil((s.lastAt + TURN_MS - Date.now()) / 1000);
      if (left <= 0 || left > 40) {
        el.hidden = true;
        return;
      }
      const mine = s.ask.seat === t.mySeat;
      const who = mine ? '你' : t.seats[s.ask.seat]?.name || '对方';
      el.hidden = false;
      el.textContent = `⏳ ${who} ${left}s`;
      el.classList.toggle('warn', mine && left <= 10);
    };
    draw();
    this.clockTimer = setInterval(draw, 500);
  }

  private stopClock() {
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = null;
  }

  netInfo() {
    const t = this.table!;
    if (t.mode === 'solo') return '单机，不联网';
    if (t.mode === 'local') return '同一台手机轮流下';
    return `房间 ${t.hostCode || this.code} · ${t.mode === 'host' ? '你是房主（居中转发）' : '你是玩家'} · 延迟 ${t.rtt ?? '—'}ms`;
  }

  openChat() {
    const t = this.table;
    if (!t) return;
    this.seenChat = t.chat.length;
    this.render();
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    let off: (() => void) | null = null;
    const draw = () => {
      this.seenChat = t.chat.length;
      // 有新消息重画时，别把正在输入的文字清掉
      const prev = sheet.querySelector('#chat-in') as HTMLInputElement | null;
      const keepVal = prev ? prev.value : '';
      const hadFocus = !!prev && document.activeElement === prev;
      // 新消息进来要能看见：原来重画后一直停在最上面，聊到后面看不见自己刚发的
      const boxPrev = sheet.querySelector('#chatlines') as HTMLElement | null;
      const atBottom = !boxPrev || boxPrev.scrollTop + boxPrev.clientHeight >= boxPrev.scrollHeight - 8;
      const lines = t.chat
        .slice(-40)
        .map((l) => `<div class="chatline"><b>${esc(l.name)}</b>：${esc(l.text)}</div>`)
        .join('');
      sheet.innerHTML = `<div class="inner">
        <h3>聊天</h3>
        <div id="chatlines" style="max-height:38vh;overflow:auto">${lines || '<div class="sub">还没有人说话</div>'}</div>
        <div class="chips">${['你好！', '快点啦～', '哈哈哈', '好牌！', '再来一局', '稍等'].map((x) => `<button class="chip" data-say="${x}">${x}</button>`).join('')}</div>
        <div class="row">
          <input class="txt" id="chat-in" maxlength="40" placeholder="说点什么…" />
          <button class="btn sm" data-send>发送</button>
        </div>
        <div style="height:10px"></div>
        <button class="btn ghost" data-close>关闭</button>
        <div style="height:10px"></div>
      </div>`;
      const boxNow = sheet.querySelector('#chatlines') as HTMLElement | null;
      if (boxNow && atBottom) boxNow.scrollTop = boxNow.scrollHeight;
      const inp2 = sheet.querySelector('#chat-in') as HTMLInputElement | null;
      if (inp2 && keepVal) {
        inp2.value = keepVal;
        if (hadFocus) inp2.focus();
      }
      sheet.onclick = (e) => {
        const el = e.target as HTMLElement;
        if (el.dataset?.say) {
          t.sendChat(el.dataset.say);
          draw();
        } else if (el.closest('[data-send]')) {
          const inp = sheet.querySelector('#chat-in') as HTMLInputElement;
          t.sendChat(inp.value);
          inp.value = '';
          draw();
        } else if (el === sheet || el.hasAttribute('data-close')) {
          off?.();
          off = null;
          sheet.remove();
        }
      };
    };
    draw();
    document.body.appendChild(sheet);
    // 来消息就刷一下，不然面板一直停在打开那一刻
    off = t.on(() => {
      if (!sheet.isConnected) {
        off?.();
        return;
      }
      draw();
    });
  }

  openRules(focus?: string) {
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.innerHTML = `<div class="inner rules">
      <h3>规则与联机</h3>
      <div class="rtabs">${[
        ['ddz', '斗地主'],
        ['xq', '象棋'],
        ['jq', '军棋'],
        ['mj', '麻将'],
        ['time', '计时'],
      ]
        .map(([k, t]) => `<button class="rtab" data-go="${k}">${t}</button>`)
        .join('')}</div>
      <div class="rscroll">
      <p class="sub" style="margin-bottom:10px">同一局的每台手机跑同一份局面，只用同一个随机种子；游戏每问一个问题就编号，轮到谁的手机回答就发出去，别人的手机等到这个编号的回答再继续。房主居中转发并保存全部回答，掉线回来把错过的补给他。</p>
      <div class="rgroup" id="r-ddz"><div class="chatline"><b>斗地主</b>：54 张。发完牌先问一轮「明牌」（手牌亮给全桌看，只翻自己那一份 ×2；亮出去之后电脑会拿你剩的牌算你接不接得住，残局尤其明显，所以牌不硬别明），再叫分 1–3 作底分。叫完之后其余两家依次决定「抢地主 / 不抢」——抢一次整局倍数翻一倍，抢到的人直接当地主，被抢的人下一圈还能反抢（最多两圈）。地主定下后每人依次选「加倍 / 不加倍」：地主加倍全场翻倍，农民加倍只翻他自己那份。出一手炸弹（含王炸）翻一倍，春天（农民一手没出）与反春天（地主只出一手）再各翻一倍；地主对两农。</div>
      <div class="chatline"><b>四人斗地主</b>：两副 108 张，地主 33 张对三农；同点四张起就是炸弹，五到八张同点的炸弹更大（张数多的压张数少的，同张数比点数）。两张一样的王（双小王或双大王）能当对子出；王炸要「一小一大」一张，或者两副牌凑齐四张王才算。</div></div>
      <div class="rgroup" id="r-xq"><div class="chatline"><b>象棋</b>：红先黑后，绝杀、困毙判负；一直重复将军不变着是「长将」，判负；同一局面第三次出现（没人连将）或 60 回合无吃子作和。</div></div>
      <div class="rgroup" id="r-jq"><div class="chatline"><b>军棋·棋盘</b>：5 列 × 12 格，双方各 6 排。每方 5 个行营（梅花形摆在第 3、4、5 排）、23 个兵站、2 个大本营（底线两侧）。</div>
      <div class="chatline"><b>军棋·走法</b>：公路一格；铁路直行不限格数，中间有子就过不去、不许拐弯（双方各自的第 2 排、各自前线、左右两条边线，加中间第 3 列贯通，遇行营断开）；工兵在铁路上可以任意拐弯。地雷和军旗不能动。<b>斜线只通行营</b>：两个普通格斜对角挨着不能走，只有当起点或终点是行营（圆圈）时才多出四个斜角——行营是棋盘上唯一的十字路口，所以站在圆圈里能斜着走一步，也能从斜角一步走进空行营。</div>
      <div class="chatline"><b>军棋·行营</b>：安全区，里面的子按公路走一步（含四个斜角，共 8 个方向）、能打外面的子，自己谁都吃不到；空行营谁都能进，一个行营只能站一个子。</div>
      <div class="chatline"><b>军棋·大本营</b>：军旗必在两个大本营之一，另一个大本营开局只放地雷。开棋之后<b>任何子都走不进自己的大本营</b>（进去就再也出不来，干脆禁掉，所以摆阵时就要想好），大本营也不提供保护，里头的子照样能被吃——对方一路攻到军旗那一格就是夺旗。</div>
      <div class="chatline"><b>军棋·布阵</b>：军旗在两个大本营之一、另一个大本营只摆 1 枚地雷；剩下 2 枚地雷只能放最后两排、2 枚炸弹不能放第一排、行营开局必须空着，25 子正好占满 23 个兵站加 2 个大本营。</div>
      <div class="chatline"><b>军棋·交战</b>：司令＞军长＞师长＞旅长＞团长＞营长＞连长＞排长＞工兵，大吃小、同级同归于尽；炸弹碰任何子同归于尽（碰军旗例外，直接夺旗）；地雷只有工兵能挖，别的子碰上去自己死、雷还在。交过手的两个子互相亮明，司令阵亡后该方军旗也亮明，收局时整盘亮开好复盘。</div>
      <div class="chatline"><b>军棋·胜负</b>：夺得军旗或对方无子可动获胜；连续 160 步没打过一仗判和。</div></div>
      <div class="rgroup" id="r-mj"><div class="chatline"><b>血流成河·换三张</b>：108 张，换三张（四人各选 3 张同花色的牌，按 下家/对家/上家 方向一次性换过去）→ 定缺 → 碰杠胡。有缺门的牌必须先打完才能碰、杠、胡。胡牌不退场，接着摸打，一手牌可以多次胡，一炮也能多响，一直打到牌墙摸完。</div>
      <div class="chatline"><b>算番</b>：平胡 1 番起，对对胡 +2、七对 +4、龙七对 +8、清一色 +4、金钩钓 +4，每有一组四张算 1 个「根」加 1 番，自摸/杠上花/抢杠胡各 +1；得分 = 2^(番-1)，封顶 32 分，点炮由放炮那家付，自摸三家各付。</div></div>
      <div class="rgroup" id="r-time"><div class="chatline"><b>计时</b>：联机时顶栏会显示「还剩几秒」，轮到谁 40 秒不操作，就由电脑按最保守的一步替他走（明牌兜底不明牌、叫分兜底 1 分、抢地主兜底不抢、加倍兜底不加倍、出牌兜底按电脑的判断出一手（压不住才过）、棋类走第一个合法着法）；单机练习不计时，想多久都行。</div></div>
      <div class="chatline"><b>收局算账</b>：牌墙摸完先查两道再结——<b>花猪</b>（手里还捏着定缺那门牌，一眼能看出没打干净）赔给其他三家各 16 分；<b>查大叫</b>（缺门打干净了却没听牌）按每个听牌家能胡的最大番赔给他，封顶 32 分。胡过牌的人已经落袋，不再参与这两道检查。</div>
      <div class="chatline"><b>杠分</b>：暗杠全桌各付 2 分，补杠各付 1 分，直杠由点杠的那家付 2 分；补杠被人抢杠胡，这一杠就不成立、杠分也不下；牌墙摸完就不能杠了。</div>
      </div>
      <div style="height:10px"></div>
      <button class="btn" data-close>知道了</button>
      <div style="height:10px"></div>
    </div>`;
    document.body.appendChild(sheet);
    const sc = sheet.querySelector('.rscroll') as HTMLElement | null;
    const jump = (k: string) => {
      const node = sheet.querySelector(`#r-${k}`) as HTMLElement | null;
      if (!node || !sc) return;
      // 用两个矩形相减算相对位置：offsetTop 的 offsetParent 是内层容器，
      // 直接拿它当 scrollTop 会少算头顶的标题和标签那一截（实测差 110px）
      const top = node.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 8;
      sc.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      sheet.querySelectorAll('.rtab').forEach((n) => n.classList.toggle('on', (n as HTMLElement).dataset.go === k));
    };
    sheet.querySelectorAll('.rtab').forEach((n) => {
      (n as HTMLElement).onclick = () => jump((n as HTMLElement).dataset.go || '');
    });
    // 从哪个玩法的页面点进来就先跳到那一段：一屏就够看，不用从头找
    const alias: Record<string, string> = { ddz3: 'ddz', ddz4: 'ddz', xiangqi: 'xq', junqi: 'jq', majiang: 'mj' };
    const k0 = focus ? alias[focus] : '';
    // 刚插进 DOM 那一刻 rscroll 还没算出高度，offsetTop 会偏小；等两帧再跳
    if (k0) requestAnimationFrame(() => requestAnimationFrame(() => jump(k0)));
    sheet.onclick = (e) => {
      if ((e.target as HTMLElement).hasAttribute('data-close') || e.target === sheet) sheet.remove();
    };
  }
}

function dedupeGames() {
  return allGames();
}

