/** 锁步流程：游戏写成 Generator，yield 事件或问题。
 *  问题带座位号，只有那个座位的手机回答；回答带编号，所有手机按同一个编号继续，
 *  所以每台手机跑出来的是同一局。（参照 rich4-renew-app 的派对模式） */

export interface Ask {
  /** 问题种类，各游戏自己定义 */
  t: string;
  /** 谁来回答（座位号） */
  seat: number;
  /** 附加数据（选项、可选牌、局面提示……） */
  d?: any;
}

export type Ev = { ev: string; [k: string]: any };

export type Step = { ask: Ask } | { ev: Ev };

export type Flow<R = void> = Generator<Step, R, any>;

export const ask = (a: Ask): Step => ({ ask: a });
export const say = (ev: Ev): Step => ({ ev });
