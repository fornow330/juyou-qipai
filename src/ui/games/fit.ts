/** 棋类棋盘按「视口里真正还剩多少」定尺寸。
 *
 *  两条经验，都是踩出来的：
 *  1. 不能拿容器（.center / #gameroot）的 clientHeight 来算：棋盘的尺寸是 px 定死的，
 *     会把容器一起撑大，自己量自己越量越大（军棋实测走几步后 740 → 805，底栏被顶出屏幕）。
 *     只能从视口高度里减掉上方已占的部分、同层其它块、底部那颗按钮，剩下的才可信。
 *  2. 同层其它块（提示条、阵亡条、记谱、手牌）会随局面变高变矮，所以每帧都得重算。 */
export function availFor(el: HTMLElement, box: HTMLElement): number {
  const wrap = el.querySelector('.tablewrap') as HTMLElement | null;
  if (!wrap) return 0;
  let used = 0;
  let gaps = 0;
  for (const ch of Array.from(wrap.children)) {
    if (ch === box) continue;
    used += (ch as HTMLElement).offsetHeight;
    gaps++;
  }
  const g = parseFloat(getComputedStyle(wrap).rowGap || '0') || 0;
  const vh = document.documentElement.clientHeight;
  const top = wrap.getBoundingClientRect().top;
  const sib = el.nextElementSibling as HTMLElement | null;
  const tail = sib ? sib.offsetHeight + 16 : 0;
  return vh - top - tail - used - g * gaps;
}

/** 一帧只量一次：一局里每走一步都重绘，同步量会读到中间态 */
export function makeFit(fn: (el: HTMLElement) => void) {
  let raf = 0;
  let cur: HTMLElement | null = null;
  return (el: HTMLElement) => {
    cur = el;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (cur) fn(cur);
    });
  };
}
