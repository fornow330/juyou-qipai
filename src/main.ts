import './ui/style.css';
import { App } from './ui/app';
import { registerGames } from './net/table';
import { doudizhu3, doudizhu4 } from './games/doudizhu/engine';
import { xiangqi } from './games/xiangqi/engine';
import { junqi } from './games/junqi/engine';
import { mahjong } from './games/mahjong/engine';

registerGames([doudizhu3, doudizhu4, xiangqi, junqi, mahjong]);

const app = new App(document.getElementById('app')!);
app.boot();
