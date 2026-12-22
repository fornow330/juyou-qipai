import type { Ask, Ev, Flow } from './flow';

export interface GameCfg {
  seed: number;
  /** 座位数（含电脑） */
  seats: number;
  /** 各游戏自己的设置 */
  opts: any;
}

export interface GameDef {
  id: string;
  name: string;
  /** 最少/最多真人+电脑座位 */
  min: number;
  max: number;
  desc: string;
  create(cfg: GameCfg): { state: any; flow: Flow };
  /** 给某个座位看的局面（只含他该看到的：自己的手牌） */
  view(state: any, seat: number): any;
  /** 电脑（或托管）回答 */
  ai(state: any, a: Ask): any;
  /** 超时兜底：只做最保守的一步，绝不致负 */
  auto(state: any, a: Ask): any;
}

/** 一局：驱动 Generator，管理问题编号和回答日志。
 *  日志 [qid, payload] 就是整局的存档：重连时把种子+日志重放一遍即可回到同一刻。 */
export class Session {
  state: any;
  ask: { qid: number; seat: number; t: string; d: any } | null = null;
  over = false;
  qid = 0;
  log: { qid: number; p: any }[] = [];
  readonly cfg: GameCfg;
  readonly def: GameDef;
  private flow: Flow;
  private at = 0; // 提问时的毫秒时间戳（本地判断超时用）

  constructor(def: GameDef, cfg: GameCfg) {
    this.def = def;
    this.cfg = cfg;
    const g = def.create(cfg);
    this.state = g.state;
    this.flow = g.flow;
    this.pump();
  }

  get lastAt() {
    return this.at;
  }

  private pump(v?: any) {
    for (;;) {
      const r = this.flow.next(v);
      v = undefined;
      if (r.done) {
        this.over = true;
        this.ask = null;
        return;
      }
      const st = r.value;
      if (st && 'ask' in st) {
        const a = (st as { ask: Ask }).ask;
        this.qid++;
        this.ask = { qid: this.qid, seat: a.seat, t: a.t, d: a.d };
        this.at = Date.now();
        return;
      }
    }
  }

  /** 重置当前问题的计时起点（真人从电脑手里接过座位时用，只影响本机倒计时） */
  touch(): void {
    this.at = Date.now();
  }

  /** 回答当前问题（调用方保证是当前问题、且是正确座位） */
  answer(payload: any): void {
    if (!this.ask || this.over) return;
    this.log.push({ qid: this.ask.qid, p: payload });
    this.ask = null;
    this.pump(payload);
  }

  view(seat: number) {
    return this.def.view(this.state, seat);
  }

  /** 重放：按日志一条条回答，回到同一刻 */
  static replay(def: GameDef, cfg: GameCfg, log: { qid: number; p: any }[]): Session {
    const s = new Session(def, cfg);
    for (const l of log) {
      if (s.ask && s.ask.qid === l.qid) s.answer(l.p);
      else break;
    }
    return s;
  }
}

export type { Ask, Ev };
