import Peer, { type DataConnection } from 'peerjs';
import { Session, type GameCfg, type GameDef } from '../core/session';

/** 联机方式照搬 rich4-renew-app 的派对模式：
 *  - 锁步：每台手机跑同一局（同一随机种子），只传「玩家的回答」（带编号），别人的回答到了才继续；
 *  - 星形：房主居中转发、保存全部回答，有人断线回来把错过的回答补给他；
 *  - 连线：PeerJS 点对点（公共服务器只帮忙互相找到），4 位房间码。
 *  隐藏的手牌在各家自己的手机上算出来（朋友之间玩，和原版派对模式同样的取舍）。 */

const PREFIX = 'qipai1-';
export const TURN_MS = 40000; // 轮到你一步的等待时间
export const REJOIN_MAX = 5; // 断线重连最多试几拍（每拍 ≈2s 等 + 3s 连，约 25 秒）
export const REJOIN_WAIT = 2000;
export const REJOIN_TRY = 3000;
export const AI_DELAY = 700; // 电脑思考的假延迟
/** 托管时不再装「像人在想」：连着走一步一个 700ms，一局象棋上百步要三分钟以上。
 *  棋类一局动辄两三百步，再压一档才不会看着像卡住。 */
const AI_FAST = 320;
const AI_FAST_BOARD = 240;
/** 心跳 4 秒一次，断了 14 秒（连着三拍没回话）就当掉线，交给电脑。
 *  以前只等 PeerJS 的 close：手机直接关页面、断网时这条 close 往往很久才来甚至不来，
 *  房主就只能每步死等 40 秒兜底，一局被拖成十几分钟。 */
const GONE_MS = 10000;

export interface Seat {
  id: string;
  name: string;
  ai: boolean;
  away: boolean;
}

export type Mode = 'solo' | 'local' | 'host' | 'guest';

/* 房主局的存档：房主误刷新、手机自动回收标签页时，房间码还留在别人手里，
 * 但房主这一侧的桌子和局面全没了，客人只会对着「重连中」干等到放弃。
 * 把房间码 + 座位表 + 整局回答日志落一行 localStorage，刷新回来能原地重建：
 * 固定房间码正好是 PeerJS 的 id，客人那边每 2.5 秒重试一次，谁先到谁接上。 */
const HOST_KEY = 'qipai.host.v1';
const HOST_TTL = 12 * 3600 * 1000;

export interface HostSaved {
  code: string;
  tab: string;
  gameId: string;
  cfg: GameCfg | null;
  seats: Seat[];
  log: any[];
  at: number;
}

export function readHostSaved(): HostSaved | null {
  try {
    const j = JSON.parse(localStorage.getItem(HOST_KEY) || 'null');
    if (!j || typeof j.code !== 'string' || !/^\d{4}$/.test(j.code)) return null;
    if (Date.now() - (Number(j.at) || 0) > HOST_TTL) return null;
    if (!Array.isArray(j.seats) || !j.seats.length) return null;
    if (String(j.tab || '') !== tabId()) return null;
    return {
      code: j.code,
      tab: String(j.tab || ''),
      gameId: String(j.gameId || ''),
      cfg: j.cfg && typeof j.cfg === 'object' ? j.cfg : null,
      seats: j.seats.filter((s: any) => s && typeof s.id === 'string').map((s: any) => ({ id: s.id, name: String(s.name || ''), ai: !!s.ai, away: !!s.away })),
      log: Array.isArray(j.log) ? j.log : [],
      at: Number(j.at) || 0,
    };
  } catch {
    return null;
  }
}

export function clearHostSaved(code?: string) {
  try {
    const j = JSON.parse(localStorage.getItem(HOST_KEY) || 'null');
    if (!code || (j && j.code === code)) localStorage.removeItem(HOST_KEY);
  } catch {}
}

export interface ChatLine {
  seat: number;
  name: string;
  text: string;
  at: number;
}

type Msg =
  | { k: 'hi'; id: string; name: string }
  | {
      k: 'welcome';
      seat: number;
      seats: Seat[];
      gameId?: string;
      game?: { gameId: string; cfg: GameCfg; log: { qid: number; p: any }[] };
    }
  | { k: 'seats'; seats: Seat[] }
  | { k: 'go'; gameId: string; cfg: GameCfg; seats: Seat[] }
  | { k: 'ans'; qid: number; p: any }
  | { k: 'sync'; gameId?: string; cfg: GameCfg; log: { qid: number; p: any }[] }
  | { k: 'chat'; seat: number; name: string; text: string; at: number }
  | { k: 'ping'; t: number }
  | { k: 'pong'; t: number }
  | { k: 'bye'; why?: 'host' };

/** 每个标签页一个稳定 id：用 sessionStorage 而不是 localStorage，
 *  否则同一浏览器开两个标签页（自己跟自己联机测试、或者手机分屏双开）会撞成同一个 id，
 *  房主会把自己的座位当成客人。同一标签页刷新后 id 不变，断线重连照样认得出自己。 */
export function newId(): string {
  const k = 'qipai.sid';
  const mk = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  try {
    let v = sessionStorage.getItem(k);
    if (!v) {
      v = mk();
      sessionStorage.setItem(k, v);
    }
    return v;
  } catch {
    return mk();
  }
}

/** 这个标签页的身份：刷新不变，新开一个标签页就是新的。
 *  同一台电脑开两个标签页（一个当房主、一个当客人）时，两者共享 localStorage，
 *  房主存档要认标签页，不然客人那边首页也会冒出「继续当房主」，一点就把房主的房间码抢走了 */
export function tabId(): string {
  const k = 'qipai.tab';
  try {
    let v = sessionStorage.getItem(k);
    if (!v) {
      v = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      sessionStorage.setItem(k, v);
    }
    return v;
  } catch {
    return 'noTab';
  }
}

export function myName(): string {
  return localStorage.getItem('qipai.name') || '';
}

/** 一张桌子：单机、同机轮流、房主、客人，四种模式共用一套「回答」接口 */
export class Table {
  session: Session | null = null;
  seats: Seat[];
  mySeat = 0;
  mode: Mode;
  chat: ChatLine[] = [];
  rtt: number | null = null;
  error = '';
  connected = true;
  /** 玩家点「看看棋盘」收起过的结算层（按游戏名记）。
   *  挂在桌上而不是模块全局：退房开新桌后要能重新弹，不然结算层永远不出现了 */
  readonly ovDismissed = new Set<string>();

  /** 托管节奏：棋类步数多，走得更利索一点 */
  private fastMs() {
    const id = this.def?.id;
    return id === 'xiangqi' || id === 'junqi' ? AI_FAST_BOARD : AI_FAST;
  }

  /** 房主/单机：每步的截止时间（毫秒时间戳） */
  deadline = 0;
  private ls: (() => void)[] = [];
  private timer: any = null;
  private peer: Peer | null = null;
  private conns = new Map<string, DataConnection>();
  private conn: DataConnection | null = null;
  private log: { qid: number; p: any }[] = [];
  private pingTimer: any = null;
  /** 房主：盯着每个客人的心跳，掉线的座位交给电脑 */
  private watchTimer: any = null;
  private lastPing = 0;
  /** 断线自动重连的尝试次数，连回一次就清零 */
  private rejoin = 0;
  /** 重连可能同时排上好几个（每关一次连接就排一个 2.5 秒的定时器），
   *  并发的 joinRoom 会互相顶掉连接：客人手上留着后建的那条，房主表里存的却是先到的
   *  那条，之后房主广播全发给了一条已经死掉的连接，客人再也收不到东西。
   *  用「代数」把过期的那些整批作废，只让最新一轮生效。 */
  private seq = 0;
  private reTimer: any = null;
  /** 主动离开：标记后不再自动重连 */
  private gone = false;
  /** 客人侧最近一次收到房主消息的时间：心跳发得出去但没人回，就等于断线了 */
  private lastRx = 0;
  /** 托管：轮到自己时照电脑的思路自己走，不用手点（客人也支持，自己算自己答，照样发给房主） */
  tut = false;
  /** 本桌累计分 + 已结算局数：连打几局能看总账，换桌（新 Table）才清零 */
  total: number[] = [];
  rounds = 0;
  /** 已经合并过分数的那一局（按种子认，重放/重连会重建 Session 对象，认对象会重复累加） */
  private scoredKey = '';
  readonly id = newId();
  hostCode = '';

  constructor(
    public def: GameDef | null,
    seats: Seat[],
    public cfg: GameCfg | null,
    mode: Mode,
  ) {
    this.seats = seats;
    this.mode = mode;
    if (mode === 'solo' || mode === 'local') this.begin();
  }

  on(cb: () => void) {
    this.ls.push(cb);
    return () => (this.ls = this.ls.filter((f) => f !== cb));
  }

  emit() {
    this.settleTotal();
    for (const f of this.ls) f();
  }

  /** 一局结束就把结算分记进本桌总账（棋类按胜负记 +1/-1，和棋不加） */
  private settleTotal() {
    const s = this.session;
    if (!s || !s.over) return;
    const cfgKey = `${s.cfg?.seed ?? 0}:${s.cfg?.seats ?? 0}`;
    if (cfgKey === this.scoredKey) return;
    this.scoredKey = cfgKey;
    const st: any = s.state || {};
    const arr = st.result || st.scores;
    if (Array.isArray(arr) && arr.length) {
      for (let i = 0; i < arr.length; i++) {
        const x = arr[i];
        const d = typeof x === 'number' ? x : x && typeof x.score === 'number' ? x.score : 0;
        this.total[i] = (this.total[i] || 0) + d;
      }
      this.rounds++;
      return;
    }
    if (typeof st.winner === 'number') {
      // 和棋也要算一局：以前只有分出胜负才 rounds++，下了四局和了两局，
      // 结算却写「本桌 2 局」，跟自己点过的「再来一局」次数对不上
      if (st.winner !== 2) {
        for (let i = 0; i < Math.max(2, this.seats.length); i++) {
          this.total[i] = (this.total[i] || 0) + (i === st.winner ? 1 : -1);
        }
      }
      this.rounds++;
    }
  }

  /** 当前由谁回答（同机轮流时就是本机在操作的那一家） */
  actingSeat(): number {
    return this.mode === 'local' ? (this.session?.ask?.seat ?? 0) : this.mySeat;
  }

  canAnswer(): boolean {
    const a = this.session?.ask;
    if (!a) return false;
    if (this.mode === 'local') return true;
    return a.seat === this.mySeat;
  }

  begin() {
    if (!this.def || !this.cfg) return;
    this.session = new Session(this.def, this.cfg);
    this.log = this.session.log.slice();
    this.schedule();
    this.emit();
  }

  answer(p: any) {
    const a = this.session?.ask;
    if (!a) return;
    // 客人只能回答自己座位的问题，免得答错一步把整局带歪
    if (this.mode === 'guest' && a.seat !== this.mySeat) return;
    this.session!.answer(p);
    this.log = this.session!.log.slice();
    if (this.mode === 'host') {
      this.bcast({ k: 'ans', qid: a.qid, p });
      this.saveHost();
    }
    if (this.mode === 'guest') this.send({ k: 'ans', qid: a.qid, p });
    this.schedule();
    this.emit();
  }

  /** 悔棋（只在单机练习里开放）：重放一边日志一边记下每步是谁走的，
   *  截到「我最后一手之前」再重建对局。联机是锁步的，撤一步等于把别人的桌面也改了，
   *  所以桌主/客人模式一律不给。 */
  undo(): boolean {
    const def = this.def;
    const cfg = this.cfg;
    const log = this.session ? this.session.log.slice() : [];
    if (!def || !cfg || this.mode !== 'solo' || !log.length) return false;
    const probe = new Session(def, cfg);
    const seats: number[] = [];
    for (const l of log) {
      if (!probe.ask || probe.ask.qid !== l.qid) break;
      seats.push(probe.ask.seat);
      probe.answer(l.p);
    }
    let cut = -1;
    for (let i = log.length - 1; i >= 0; i--)
      if (seats[i] === this.mySeat) {
        cut = i;
        break;
      }
    if (cut < 0) return false;
    this.session = Session.replay(def, cfg, log.slice(0, cut));
    this.log = this.session.log.slice();
    this.schedule();
    this.emit();
    return true;
  }

  /** 开关托管：开了立刻接着走，关了就还给自己 */
  setTut(v: boolean) {
    if (this.tut === v) return;
    this.tut = v;
    this.schedule();
    this.emit();
  }

  /** 房主/单机：电脑补位、断线托管、超时兜底 */
  private schedule() {
    clearTimeout(this.timer);
    const s = this.session;
    if (!s || s.over || !s.ask) return;
    if (this.mode === 'guest') {
      // 托管中的客人：自己替自己走一步再报给房主（不托管就等玩家点）
      if (this.tut && s.ask.seat === this.mySeat) {
        this.deadline = Date.now() + this.fastMs();
        this.timer = setTimeout(() => this.tutStep(), this.fastMs());
      }
      return;
    }
    const a = s.ask;
    // 托管：把自己的座位当电脑座，走完继续
    if (this.mode !== 'local' && this.tut && a.seat === this.mySeat) {
      this.deadline = Date.now() + this.fastMs();
      this.timer = setTimeout(() => this.autoStep(), this.fastMs());
      return;
    }
    if (this.mode === 'local') {
      this.deadline = s.lastAt + TURN_MS;
      return;
    }
    const seat = this.seats[a.seat];
    const ai = !seat || seat.ai || seat.away;
    // 单机里坐在那儿的只有你自己，没人等着：别到点替你打牌。
    // （以前单机也会 40 秒超时兜底，摆棋摆到一半、想牌想久了，牌和布阵会被电脑顶掉）
    if (this.mode === 'solo' && !ai) {
      this.deadline = 0;
      return;
    }
    const wait = ai ? (this.tut ? this.fastMs() : AI_DELAY) : Math.max(0, s.lastAt + TURN_MS - Date.now());
    this.deadline = Date.now() + wait;
    this.timer = setTimeout(() => this.autoStep(), wait);
  }

  /** 托管替我走一步（客人模式也走这条：算完直接 answer，answer 会发给房主） */
  private tutStep() {
    const s = this.session;
    if (!s || s.over || !s.ask || s.ask.seat !== this.mySeat) return;
    const q = { t: s.ask.t, seat: s.ask.seat, d: s.ask.d };
    let p: any;
    try {
      p = this.def!.ai(s.state, q);
    } catch {
      p = this.def!.auto(s.state, q);
    }
    this.answer(p);
  }

  private autoStep() {
    const s = this.session;
    if (!s || s.over || !s.ask) return;
    const a = s.ask;
    const st = this.seats[a.seat];
    const q = { t: a.t, seat: a.seat, d: a.d };
    let p: any;
    try {
      const tut = this.tut && a.seat === this.mySeat;
      p = st && !st.ai && !st.away && !tut ? this.def!.auto(s.state, q) : this.def!.ai(s.state, q);
    } catch {
      p = this.def!.auto(s.state, q);
    }
    this.answer(p);
  }

  /* ---------------- 房间 ---------------- */

  /** 房主这一侧的存档：只存复原必需的四样（房间码 / 玩法 / 开局参数 / 回答日志） */
  private saveHost() {
    if (this.mode !== 'host' || !this.def || !this.hostCode) return;
    try {
      localStorage.setItem(
        HOST_KEY,
        JSON.stringify({ code: this.hostCode, tab: tabId(), gameId: this.def.id, cfg: this.cfg, seats: this.seats, log: this.cfg ? this.log : [], at: Date.now() }),
      );
    } catch {}
  }

  async hostRoom(code: string) {
    await new Promise<void>((res, rej) => {
      const peer = new Peer(PREFIX + code, { debug: 0 });
      peer.on('open', () => {
        this.peer = peer;
        res();
      });
      peer.on('error', (e: any) => {
        if (this.peer) return;
        try {
          peer.destroy();
        } catch {}
        if (e?.type === 'unavailable-id') rej(new Error('这个房间码有人用了，换一个'));
        else rej(new Error('连不上联机服务器，检查网络'));
      });
      peer.on('connection', (c) => this.onJoin(c));
      peer.on('disconnected', () => peer.reconnect());
    });
    this.mode = 'host';
    this.mySeat = 0;
    this.seats = this.seats.length ? this.seats : [{ id: this.id, name: '房主', ai: false, away: false }];
    this.seats[0] = { id: this.id, name: this.seats[0]?.name || '房主', ai: false, away: false };
    this.startPing();
    this.startWatch();
    this.saveHost();
    this.emit();
  }

  /** 刷新/误关之后把房间原样接回来：同一个房间码 = 同一个 PeerJS id，客人重连就能找到 */
  async resumeRoom(code: string, cfg: GameCfg | null, log: any[]) {
    await this.hostRoom(code);
    if (cfg && this.def) {
      this.cfg = cfg;
      this.session = Session.replay(this.def, cfg, log.slice());
      this.log = this.session.log.slice();
      this.saveHost();
    } else {
      this.cfg = null;
      this.session = null;
      this.log = [];
    }
    this.schedule();
    this.emit();
  }

  /** 房主：心跳断了就把这个座位标成掉线（下一拍就由电脑接手），人一回来立刻还给他 */
  private startWatch() {
    clearInterval(this.watchTimer);
    this.watchTimer = setInterval(() => {
      if (this.mode !== 'host' || this.gone) return;
      let ch = false;
      for (const [id, cc] of this.conns) {
        const seen = (cc as any).seenAt || 0;
        if (!seen) continue;
        const seat = this.seats.findIndex((s) => s.id === id && !s.ai);
        if (seat < 0 || this.seats[seat].away) continue;
        if (Date.now() - seen > GONE_MS) {
          this.seats[seat].away = true;
          // 这条连接已经明确关了就别再留在广播名单里：往死人身上发消息没意义，
          // 名单也会随着反复掉线越攒越长
          const dead = this.conns.get(id);
          if (dead && !(dead as any).open) this.conns.delete(id);
          this.chat.push({ seat, name: this.seats[seat].name, text: '掉线了，先由电脑接手', at: Date.now() });
          ch = true;
        }
      }
      if (!ch) return;
      this.bcast({ k: 'seats', seats: this.seats });
      this.schedule();
      this.emit();
    }, 4000);
  }

  /** 两个人用同一个名字坐到一张桌上，出牌、结算就分不清谁是谁了：重名自动加序号 */
  private uniqueName(base: string, seat: number): string {
    let nm = base;
    for (let k = 2; k < 100; k++) {
      if (!this.seats.some((s, i) => i !== seat && s.name === nm)) break;
      nm = [...base].slice(0, 7).join('') + k;
    }
    return nm;
  }

  private onJoin(c: DataConnection) {
    // 这条连接最后一次说话的时间：心跳、回答、聊天都算，房主靠它判断人还在不在
    (c as any).seenAt = Date.now();
    /** 收到任何消息都算「人还在」；如果之前被判掉线、交给了电脑，现在把座位还给他 */
    const markAlive = () => {
      (c as any).seenAt = Date.now();
      for (const [id, cc] of this.conns) {
        if (cc !== c) continue;
        const seat = this.seats.findIndex((s) => s.id === id && !s.ai);
        if (seat < 0 || !this.seats[seat].away) break;
        this.seats[seat].away = false;
        // 轮到他这一步：重新给满等待时间，别刚回来就立刻被电脑顶掉
        if (this.session?.ask && this.session.ask.seat === seat) this.session.touch();
        this.bcast({ k: 'seats', seats: this.seats });
        this.schedule();
        this.emit();
      }
    };
    c.on('data', (raw: any) => {
      let m: Msg;
      try {
        m = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        return;
      }
      markAlive();
      if (m.k === 'hi') {
        // 客人和房主撞了同一个 id（同一标签页开两个牌桌）时，给客人加后缀区分
        const pid = m.id === this.id ? `${m.id}-g` : m.id;
        // 老客人回来：按 id 找回原座位
        let seat = this.seats.findIndex((s) => s.id === pid && !s.ai);
        if (seat < 0) {
          seat = this.seats.findIndex((s) => s.ai);
          if (seat < 0 && this.seats.length < (this.def?.max ?? 4)) {
            this.seats.push({ id: pid, name: '', ai: true, away: false });
            seat = this.seats.length - 1;
          }
          /* 座位满了、但有人正「断线中」：让他顶上去。
             手机把标签页整个回收掉再打开时，客人手上已经没有上一轮那个 id
             （它存在 sessionStorage 里，随标签页一起没了），按 id 认不出自己，
             只能按「这个座位的主人此刻确实没有连接」认。away 标记就是
             「连接断了」时打的，且那一刻已经从 conns 里摘掉，所以这里不会
             抢到一个还活着的连接。原主人再回来会被拒（先到先得）。 */
          if (seat < 0) seat = this.seats.findIndex((s) => !s.ai && s.away);
          if (seat < 0) {
            c.send(JSON.stringify({ k: 'bye' }));
            c.close();
            return;
          }
        }
        const base = cleanName(m.name) || `玩家${seat + 1}`;
        this.seats[seat] = { id: pid, name: this.uniqueName(base, seat), ai: false, away: false };
        this.conns.set(pid, c);
        // 真人刚接手电脑的位置：从这一刻重新计时，别让原来的 AI 定时器替他把这步走掉
        if (this.session?.ask && this.session.ask.seat === seat) this.session.touch();
        this.schedule();
        c.send(
          JSON.stringify({
            k: 'welcome',
            seat,
            seats: this.seats,
            gameId: this.def?.id,
            game: this.session && this.cfg && this.def ? { gameId: this.def.id, cfg: this.cfg, log: this.log } : undefined,
          } as Msg),
        );
        this.bcast({ k: 'seats', seats: this.seats }, c);
        this.emit();
      } else if (m.k === 'ans') {
        const a = this.session?.ask;
        if (!a || a.qid !== m.qid) {
          // 迟到的回答：这一手房主已经过了（多半是超时托管代打了），客人那边却已经把这张
          // 答案套在自己那份局上，两份状态从此对不上，之后每一条 ans 都会因为 qid 不合被丢，
          // 客人就永远卡在这一步。直接把整局日志发过去让他重放一遍。
          if (this.session && this.cfg && this.def) {
            c.send(JSON.stringify({ k: 'sync', gameId: this.def.id, cfg: this.cfg, log: this.log } as Msg));
          }
          return;
        }
        // 只认这个连接自己座位上的回答，不然任何客人能替别人出牌
        let seat = -1;
        for (const [id, cc] of this.conns) if (cc === c) seat = this.seats.findIndex((x) => x.id === id);
        if (seat !== a.seat) return;
        this.answer(m.p);
      } else if (m.k === 'chat') {
        const seat = this.seats.findIndex((s) => this.conns.get(s.id) === c);
        this.say(seat >= 0 ? seat : 0, m.text);
      } else if (m.k === 'ping') {
        c.send(JSON.stringify({ k: 'pong', t: m.t }));
      } else if (m.k === 'pong') {
        // 房主也要算延迟：以前只回 pong 不接 pong，房主那边永远是 —
        this.rtt = Date.now() - m.t;
        this.emit();
      } else if (m.k === 'bye') {
        // 客人主动退出：座位标成断线，由电脑顶
        for (const [id, cc] of this.conns) {
          if (cc !== c) continue;
          const seat = this.seats.findIndex((s) => s.id === id);
          if (seat >= 0) this.seats[seat].away = true;
          this.conns.delete(id);
        }
        c.close();
        if (this.session) this.schedule();
        this.emit();
      }
    });
    c.on('close', () => {
      // 只收拾「还是这条连接」的座位：客人重连后旧连接才关，
      // 旧连接不能把新连接从表里删掉，否则房主以后再广播就找不到他
      for (const [id, cc] of this.conns) if (cc === c) {
        const seat = this.seats.findIndex((s) => s.id === id);
        if (seat >= 0) this.seats[seat].away = true;
        this.conns.delete(id);
      }
      if (this.session) this.schedule();
      this.emit();
    });
  }

  async joinRoom(code: string, name: string, waitMs = 12000) {
    // 重连时先把上一轮的连接和待跑的重连定时器清掉，不然会越连越多
    clearInterval(this.pingTimer);
    clearTimeout(this.reTimer);
    this.reTimer = null;
    const my = ++this.seq;
    this.gone = false;
    try {
      this.peer?.destroy();
    } catch {}
    this.peer = null;
    this.conn = null;
    await new Promise<void>((res, rej) => {
      let settled = false;
      const ok = () => {
        if (my !== this.seq) return;
        if (!settled) {
          settled = true;
          // 收到了 welcome 就把「12 秒找不到房间」的定时器撤掉：
          // 留着它虽然 fail 里会判 settled 不会再报错，但白挂一个定时器
          clearTimeout(to);
          res();
        }
      };
      (this as any)._welcomed = ok;
      const peer = new Peer({ debug: 0 });
      this.peer = peer; // 先记下来，失败时也能销毁，不留悬空连接
      const fail = (msg: string) => {
        if (my !== this.seq) return;
        if (settled) return;
        settled = true;
        clearTimeout(to);
        try {
          peer.destroy();
        } catch {}
        if (this.peer === peer) this.peer = null;
        rej(new Error(msg));
        /* 连不上不等于房间没了：房主可能正好在刷新页面 / 手机把标签页回收了，
           他那边把房间接回来要几秒到几十秒（同一个房间码得等旧连接释放）。
           已经在房间里的人不能就此躺平不动，按节奏继续试，试满 5 拍再认输；
           自己主动退出（gone）或者已经有更新一轮在跑了，就不再排。 */
        if (!this.gone && my === this.seq && this.rejoin < REJOIN_MAX) {
          this.rejoin++;
          if (this.rejoin >= REJOIN_MAX) {
            this.error = '和房主断开了，重连通不上';
            this.emit();
            return;
          }
          clearTimeout(this.reTimer);
          this.reTimer = setTimeout(() => {
            if (!this.gone && my === this.seq) this.joinRoom(code, name, REJOIN_TRY).catch(() => {});
          }, REJOIN_WAIT);
        }
      };
      let to: any = null;
      // 房间满/被关时房主会发 bye，用它把 joinRoom 立刻失败掉
      (this as any)._joinFail = (msg: string) => fail(msg);
      peer.on('open', () => {
        if (my !== this.seq) return;
        const c = peer.connect(PREFIX + code, { reliable: true });
        to = setTimeout(() => fail('找不到这个房间，检查房间码和网络'), waitMs);
        c.on('open', () => {
          if (my !== this.seq) {
            try {
              c.close();
            } catch {}
            return;
          }
          this.conn = c;
          this.rejoin = 0;
          c.send(JSON.stringify({ k: 'hi', id: this.id, name } as Msg));
          this.startPing();
        });
        c.on('data', (raw: any) => {
          if (my !== this.seq) return;
          this.onMsg(raw);
        });
        const lost = () => {
          if (my !== this.seq) return;
          this.connected = false;
          this.emit();
          // 主动退出、或者连试几次都不行就别再骚扰了
          if (this.gone) return;
          if (this.rejoin >= REJOIN_MAX) {
            this.error = '和房主断开了，重连通不上';
            this.emit();
            return;
          }
          // 断线自动重连（切后台、进隧道、房主关页都会断）
          clearTimeout(this.reTimer);
          this.reTimer = setTimeout(() => {
            if (!this.gone && my === this.seq) this.joinRoom(code, name, REJOIN_TRY).catch(() => {});
          }, REJOIN_WAIT);
        };
        // 看门狗（startPing）拿到同一个函数，两条路只走一套重连
        (this as any)._lost = lost;
        c.on('close', lost);
      });
      peer.on('error', () => fail('连不上联机服务器，检查网络'));
    });
    this.mode = 'guest';
  }

  private onMsg(raw: any) {
    let m: Msg;
    try {
      m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    // 收到任何一条都算房主还活着，心跳看门狗据此判断断没断
    this.lastRx = Date.now();
    if (m.k === 'welcome') {
      this.mySeat = m.seat;
      this.seats = m.seats;
      this.connected = true;
      this.lastRx = Date.now();
      this.rejoin = 0;
      this.error = '';
      if (m.gameId && !this.def) this.def = defById(m.gameId) || this.def;
      const w = (this as any)._welcomed as (() => void) | undefined;
      if (w) w();
      (this as any)._joinFail = undefined;
      if (m.game) {
        this.def = defById(m.game.gameId) || this.def;
        this.cfg = m.game.cfg;
        if (this.def) this.session = Session.replay(this.def, m.game.cfg, m.game.log);
        this.log = m.game.log.slice();
      }
      this.emit();
    } else if (m.k === 'seats') {
      this.seats = m.seats;
      this.emit();
    } else if (m.k === 'go') {
      this.def = defById(m.gameId) || this.def;
      this.cfg = m.cfg;
      this.seats = m.seats;
      if (this.def) this.session = new Session(this.def, m.cfg);
      this.log = [];
      /* 客人这边也要把「关掉的结算卡」忘掉：以前只在房主 start() 里清，
         客人点过一次「看看棋盘」之后，这些 key 就一直留在自己的表里，
         房主开下一局、这一局打完，showOver 直接被 return 掉——
         客人从此再也看不到结算卡（连「等房主开下一局」的小条都没有）。 */
      this.ovDismissed.clear();
      this.schedule(); // 开了托管的客人在新局第一步就该自己动，别干等房主 40 秒
      this.emit();
    } else if (m.k === 'ans') {
      const a = this.session?.ask;
      if (a && a.qid === m.qid) {
        this.session!.answer(m.p);
        this.log = this.session!.log.slice();
        // 别人这一手落定后可能就轮到自己了：托管要靠这里重新排一次，
        // 否则客人的托管只有在自己答完那一瞬才会被激活一次
        this.schedule();
        this.emit();
      }
    } else if (m.k === 'sync') {
      // 房主说我这一步没对上：按房主的日志把整局重放一遍，回到同一条线上
      if (m.gameId && !this.def) this.def = defById(m.gameId) || this.def;
      this.cfg = m.cfg;
      // 必须先换成房主的日志再重放：拿自己那份旧日志重放，等于原地踏步，
      // 重放出来的局面和日志条数对不上，下一步又得再 sync 一次
      this.log = (m.log || []).slice();
      if (this.def) this.session = Session.replay(this.def, m.cfg, this.log);
      this.schedule();
      this.emit();
    } else if (m.k === 'chat') {
      this.chat.push({ seat: m.seat, name: m.name, text: m.text, at: m.at });
      this.emit();
    } else if (m.k === 'ping') {
      this.send({ k: 'pong', t: m.t });
    } else if (m.k === 'pong') {
      this.rtt = Date.now() - m.t;
      this.emit();
    } else if (m.k === 'bye') {
      this.error = m.why === 'host' ? '房主离开了房间' : '房间已满或房间已关闭';
      this.connected = false;
      this.gone = true;
      clearTimeout(this.timer);
      clearInterval(this.pingTimer);
      const f = (this as any)._joinFail as ((s: string) => void) | undefined;
      if (f) f(this.error);
      this.emit();
    }
  }

  /** 再来一局（房主/单机） */
  restart(cfg: GameCfg) {
    if (this.mode === 'guest') return;
    this.start(cfg);
  }

  /** 房主开局：所有人收到同样的种子和座位表 */
  start(cfg: GameCfg) {
    if (!this.def) return;
    this.cfg = cfg;
    this.session = new Session(this.def, cfg);
    this.ovDismissed.clear();
    this.log = this.session.log.slice();
    this.bcast({ k: 'go', gameId: this.def.id, cfg, seats: this.seats });
    this.saveHost();
    this.schedule();
    this.emit();
  }

  setSeats(seats: Seat[]) {
    this.seats = seats;
    this.bcast({ k: 'seats', seats });
    this.saveHost();
    this.emit();
  }

  sendChat(text: string) {
    const t = String(text).slice(0, 40);
    if (!t) return;
    if (this.mode === 'guest') {
      // 客人只发出去，等房主广播回来再显示，避免自己这边出现两条
      this.send({ k: 'chat', seat: this.mySeat, name: '', text: t, at: Date.now() });
      return;
    }
    this.say(this.actingSeat(), t);
  }

  private say(seat: number, text: string) {
    const name = this.seats[seat]?.name || '玩家';
    const line = { seat, name, text, at: Date.now() };
    this.chat.push(line);
    if (this.chat.length > 60) this.chat.shift();
    if (this.mode === 'host') this.bcast({ k: 'chat', ...line });
    this.emit();
  }

  private send(m: Msg) {
    this.conn?.send(JSON.stringify(m));
  }

  private bcast(m: Msg, except?: DataConnection) {
    for (const c of this.conns.values()) {
      if (c === except || !c.open) continue;
      c.send(JSON.stringify(m));
    }
  }

  private startPing() {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      this.lastPing = Date.now();
      const m = { k: 'ping', t: this.lastPing } as Msg;
      if (this.mode === 'host') this.bcast(m);
      else {
        this.send(m);
        /* 房主那边把页面关了、网络断了，conn 的 close 不一定马上来（实测房主关页后
           客人这边 96 秒还显示「在线」、卡在等房主，永远等不到提示）。
           心跳还在发却连续 12 秒没收到房主任何消息，就直接当成断线：pill 变「重连中」，
           并走上和 close 一样的重连链（试满 8 拍再报「和房主断开了」）。 */
        if (this.connected && this.lastRx && Date.now() - this.lastRx > 12000) {
          this.connected = false;
          this.emit();
          const lost = (this as any)._lost as (() => void) | undefined;
          if (!this.gone && lost) lost();
        }
      }
    }, 4000);
  }

  /** silent：页面被刷新/关掉（不是主动散房）。这时候不能喊「房主离开了房间」，
   *  否则客人那边会把房间判成死局、停止重连，房主几秒后把房间接回来也没人连了。 */
  leave(silent = false) {
    this.gone = true;
    clearTimeout(this.timer);
    clearInterval(this.pingTimer);
    clearInterval(this.watchTimer);
    if (this.mode === 'guest' && !silent) {
      try {
        this.send({ k: 'bye' });
      } catch {}
    } else if (this.mode === 'host' && !silent) {
      // 房主解散：先告诉客人房间没了，别让他们傻等重连
      try {
        this.bcast({ k: 'bye', why: 'host' });
      } catch {}
    }
    const p0 = this.peer;
    // 给 bye 一点时间发出去，立刻 destroy 会把它掐掉，客人只能干等重连
    setTimeout(() => {
      try {
        p0?.destroy();
      } catch {}
    }, 600);
    this.peer = null;
    this.conns.clear();
    this.conn = null;
  }
}

function cleanName(s: string): string {
  return [...String(s || '').replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim()].slice(0, 8).join('');
}

/** 游戏登记表（房间消息里只传 id） */
let registry: Record<string, GameDef> = {};
export function registerGames(list: GameDef[]) {
  for (const g of list) registry[g.id] = g;
}
export function defById(id: string): GameDef | undefined {
  return registry[id];
}
export function allGames(): GameDef[] {
  return Object.values(registry);
}
