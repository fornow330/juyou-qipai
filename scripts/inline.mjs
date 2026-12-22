/** 把 dist 里的 js/css 内联进 index.html，产出一个可以离线打开的单文件 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
let html = readFileSync(join(dist, 'index.html'), 'utf8');
const assets = readdirSync(join(dist, 'assets'));

for (const f of assets) {
  const full = join(dist, 'assets', f);
  if (f.endsWith('.js')) {
    const code = readFileSync(full, 'utf8');
    html = html.replace(new RegExp(`<script[^>]*src="[^"]*${f}"[^>]*></script>`), `<script type="module">${code}</script>`);
  } else if (f.endsWith('.css')) {
    const css = readFileSync(full, 'utf8');
    html = html.replace(new RegExp(`<link[^>]*href="[^"]*${f}"[^>]*>`), `<style>${css}</style>`);
  }
}
writeFileSync('qipai.html', html);
console.log('qipai.html', (html.length / 1024).toFixed(1) + 'kB');
