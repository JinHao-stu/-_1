// ============================================================
// 开源游戏素材库（逐个接入，不是打包丢进来）
// 每个游戏都：可离线运行、无外部请求、无第三方脚本、固定 id；
// 许可证与来源写在元数据里，界面逐个展示，便于审计与替换。
// - 2048：玩法源自 Gabriele Cirulli 的 2048（MIT），本文件为独立重写。
// - 汉诺塔 / Nim / 生命游戏：经典公有领域规则，本文件为独立实现。
// ============================================================

export const GAME_2048_HTML = String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#faf7f2;--ink:#241f2b;--muted:#7b7286;--line:#e7dfd4;--tile:#efe7db;--accent:#a8446a}
*{box-sizing:border-box}body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink);display:flex;flex-direction:column;align-items:center;padding:14px}
header{width:min(420px,100%);display:flex;align-items:flex-end;justify-content:space-between;gap:10px;margin-bottom:10px}
h1{font-size:20px;margin:0;letter-spacing:.02em}.sub{font-size:11px;color:var(--muted);margin-top:3px}
.scores{display:flex;gap:6px}.score{min-width:66px;padding:6px 9px;border:1px solid var(--line);border-radius:10px;background:#fff;text-align:center}
.score b{display:block;font-size:15px}.score span{font-size:9px;color:var(--muted);letter-spacing:.08em}
#board{width:min(420px,100%);aspect-ratio:1;background:#d9cfc2;border-radius:14px;padding:9px;display:grid;grid-template-columns:repeat(4,1fr);gap:9px;position:relative;touch-action:none}
.cell{background:var(--tile);border-radius:9px;display:grid;place-items:center;font-weight:700;font-size:clamp(20px,7vw,34px);color:#6b5b4d;transition:background .12s,color .12s}
.v2{background:#eee4da}.v4{background:#ede0c8}.v8{background:#f2b179;color:#fff}.v16{background:#f59563;color:#fff}.v32{background:#f67c5f;color:#fff}.v64{background:#f65e3b;color:#fff}.v128{background:#edcf72;color:#fff;font-size:clamp(17px,5.6vw,28px)}.v256{background:#edcc61;color:#fff;font-size:clamp(17px,5.6vw,28px)}.v512{background:#edc850;color:#fff;font-size:clamp(17px,5.6vw,28px)}.v1024{background:#edc53f;color:#fff;font-size:clamp(14px,4.6vw,23px)}.v2048{background:#edc22e;color:#fff;font-size:clamp(14px,4.6vw,23px);box-shadow:0 0 0 2px #fff4 inset}
#over{position:absolute;inset:0;display:none;place-items:center;background:rgba(250,247,242,.86);border-radius:14px;text-align:center;padding:20px}
#over.on{display:grid}#over b{font-size:22px}#over p{font-size:12px;color:var(--muted);line-height:1.6}
button{font:inherit;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:999px;padding:7px 13px;font-size:11px;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
footer{width:min(420px,100%);display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}
.hint{font-size:10px;color:var(--muted);line-height:1.55;max-width:270px}
</style></head><body>
<header><div><h1>2048 · 合并出 2048</h1><div class="sub">方向键 / 滑动；相同数字合并，目标是 2048</div></div>
<div class="scores"><div class="score"><b id="score">0</b><span>SCORE</span></div><div class="score"><b id="best">0</b><span>BEST</span></div></div></header>
<div id="board"></div>
<div id="over"><div><b>没有可移动的格子了</b><p>这不是失败，只是一次实验结束。<br>点「重开」再试一条不同的合并路线。</p><button class="primary" onclick="reset()">重开</button></div></div>
<footer><span class="hint">先预测：你现在把新方块往哪边推，能让两个 8 靠在一起？每次移动只产生一个新方块，所以路线比运气重要。</span><span><button onclick="reset()">重开</button> <button onclick="undoMove()">撤销一步</button></span></footer>
<script>
var size=4,grid=[],score=0,prev=null,over=false;
var board=document.getElementById('board');
try{localStorage.removeItem('coisle.game2048')}catch(e){}
function empty(){var a=[];for(var i=0;i<size*size;i++)a.push(0);return a}
function reset(){grid=empty();score=0;prev=null;over=false;document.getElementById('over').classList.remove('on');addTile();addTile();draw()}
function addTile(){var free=[];for(var i=0;i<grid.length;i++)if(!grid[i])free.push(i);if(!free.length)return;var at=free[Math.floor(Math.random()*free.length)];grid[at]=Math.random()<0.9?2:4}
function snapshot(){prev={grid:grid.slice(),score:score}}
function undoMove(){if(!prev)return;grid=prev.grid.slice();score=prev.score;prev=null;over=false;document.getElementById('over').classList.remove('on');draw()}
function draw(){board.innerHTML='';for(var i=0;i<grid.length;i++){var d=document.createElement('div');d.className='cell'+(grid[i]?' v'+grid[i]:'');d.textContent=grid[i]||'';board.appendChild(d)}
document.getElementById('score').textContent=score;var best=0;try{best=Number(localStorage.getItem('coisle.2048.best')||0)}catch(e){}if(score>best){best=score;try{localStorage.setItem('coisle.2048.best',String(best))}catch(e){}}document.getElementById('best').textContent=best}
function move(dir){
if(over)return;var before=grid.join(',');snapshot();
var lines=[];for(var r=0;r<size;r++){var line=[];for(var c=0;c<size;c++){var idx=dir==='left'||dir==='right'?r*size+c:c*size+r;line.push(idx)}if(dir==='right'||dir==='down')line.reverse();lines.push(line)}
var changed=false;
lines.forEach(function(line){var vals=line.map(function(i){return grid[i]}).filter(function(v){return v});var out=[];for(var i=0;i<vals.length;i++){if(vals[i]===vals[i+1]){out.push(vals[i]*2);score+=vals[i]*2;i++}else out.push(vals[i])}while(out.length<size)out.push(0);if(dir==='right'||dir==='down')out.reverse();line.forEach(function(idx,j){if(grid[idx]!==out[j])changed=true;grid[idx]=out[j]})});
if(changed){addTile();draw();if(!canMove()){over=true;document.getElementById('over').classList.add('on')}}else{prev=null}
}
function canMove(){for(var i=0;i<grid.length;i++){if(!grid[i])return true;var r=Math.floor(i/size),c=i%size;if(c<size-1&&grid[i]===grid[i+1])return true;if(r<size-1&&grid[i]===grid[i+size])return true}return false}
window.addEventListener('keydown',function(e){var k=e.key;if(k==='ArrowLeft')move('left');else if(k==='ArrowRight')move('right');else if(k==='ArrowUp')move('up');else if(k==='ArrowDown')move('down');else return;e.preventDefault()});
var sx=0,sy=0;board.addEventListener('pointerdown',function(e){sx=e.clientX;sy=e.clientY});board.addEventListener('pointerup',function(e){var dx=e.clientX-sx,dy=e.clientY-sy;if(Math.abs(dx)<18&&Math.abs(dy)<18)return;if(Math.abs(dx)>Math.abs(dy))move(dx>0?'right':'left');else move(dy>0?'down':'up')});
reset();
</script></body></html>`

export const HANOI_HTML = String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#faf7f2;--ink:#241f2b;--muted:#7b7286;--line:#e7dfd4;--accent:#a8446a}
*{box-sizing:border-box}body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink);padding:14px;display:flex;flex-direction:column;align-items:center}
header{width:min(460px,100%);display:flex;align-items:flex-end;justify-content:space-between;margin-bottom:8px}
h1{font-size:19px;margin:0}.sub{font-size:10.5px;color:var(--muted);margin-top:3px}
.stats{font-size:10px;color:var(--muted);text-align:right;line-height:1.6}.stats b{font-size:15px;color:var(--ink)}
#pegs{width:min(460px,100%);display:grid;grid-template-columns:repeat(3,1fr);gap:10px;height:230px;align-items:end;border-bottom:2px solid var(--line);padding:0 4px 8px}
.peg{position:relative;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;cursor:pointer;border-radius:10px;transition:background .15s}
.peg:hover{background:#f1e9de}.peg.on{background:#f6e7ee;outline:2px solid var(--accent);outline-offset:-2px}
.disk{height:18px;border-radius:6px;background:linear-gradient(90deg,#c98a9f,#a8446a);box-shadow:inset 0 1px 0 rgba(255,255,255,.4);transition:transform .16s}
.disk.top{outline:2px solid #fff;outline-offset:-2px}
.peg:after{content:'';position:absolute;bottom:0;left:50%;transform:translateX(-50%);width:5px;height:88%;background:#d8cdbf;border-radius:4px;z-index:-1}
.label{font-size:9px;color:var(--muted);margin-top:6px;text-align:center}
footer{width:min(460px,100%);display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;flex-wrap:wrap}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 13px;font-size:11px;cursor:pointer}
button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}
.hint{font-size:10px;color:var(--muted);line-height:1.55;max-width:300px}
</style></head><body>
<header><div><h1>汉诺塔 · 递归的最小步数</h1><div class="sub">一次只能移动一个盘，大盘不能压小盘</div></div><div class="stats">步数 <b id="steps">0</b><br>最少 <b id="min">7</b></div></header>
<div id="pegs"></div>
<footer><span class="hint" id="hint">先想：要把 3 个盘移到右边，第一步必须把最小的盘移到哪根柱？</span><span><button onclick="levelUp()">加一个盘</button> <button class="primary" onclick="reset()">重开</button></span></footer>
<script>
var n=3,towers=[[],[],[]],selected=-1,steps=0;
function reset(){n=Math.max(3,Math.min(7,n));towers=[[],[],[]];for(var i=n;i>=1;i--)towers[0].push(i);selected=-1;steps=0;render()}
function levelUp(){n=Math.min(7,n+1);reset()}
function minMoves(){return Math.pow(2,n)-1}
function render(){var root=document.getElementById('pegs');root.innerHTML='';towers.forEach(function(t,ti){var peg=document.createElement('div');peg.className='peg'+(selected===ti?' on':'');peg.onclick=function(){click(ti)};var max=Math.min(n,7);t.forEach(function(size,di){var d=document.createElement('div');d.className='disk'+(di===t.length-1?' top':'');d.style.width=(34+(size/max)*54)+'%';peg.appendChild(d)});root.appendChild(peg)});document.getElementById('steps').textContent=steps;document.getElementById('min').textContent=minMoves();document.getElementById('hint').textContent=n<=3?'先想：要把 '+n+' 个盘移到右边，第一步必须把最小的盘移到哪根柱？':'盘数变多了。别硬试，找“把上面 n-1 个盘先挪走”的递归结构。'}
function click(t){if(selected<0){if(towers[t].length){selected=t;render()}return}if(selected===t){selected=-1;render();return}var from=towers[selected],to=towers[t];var disk=from[from.length-1];if(!disk){selected=-1;render();return}if(to.length&&to[to.length-1]<disk){document.getElementById('hint').textContent='不能把大盘压在小盘上。先给这个盘找一个更大的落脚点。';selected=-1;render();return}from.pop();to.push(disk);steps++;selected=-1;render();if(towers[2].length===n){document.getElementById('hint').textContent='完成：用了 '+steps+' 步，最少 '+minMoves()+' 步。多一个盘，最少步数几乎翻倍——这就是指数增长。'}}
reset();
</script></body></html>`

export const NIM_HTML = String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#faf7f2;--ink:#241f2b;--muted:#7b7286;--line:#e7dfd4;--accent:#a8446a}
*{box-sizing:border-box}body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink);padding:14px;display:flex;flex-direction:column;align-items:center}
header{width:min(460px,100%);display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:10px}
h1{font-size:19px;margin:0}.sub{font-size:10.5px;color:var(--muted);margin-top:3px}
.turn{font-size:11px;color:var(--accent);font-weight:600}
#piles{width:min(460px,100%);display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.pile{border:1px solid var(--line);border-radius:14px;background:#fff;padding:10px;min-height:130px;cursor:pointer;display:flex;flex-direction:column;gap:5px;transition:border-color .15s,background .15s}
.pile:hover{border-color:var(--accent)}.pile.on{background:#f9eef2;border-color:var(--accent)}
.pile b{font-size:11px;color:var(--muted)}.sticks{display:flex;flex-wrap:wrap;gap:4px;flex:1;align-content:flex-start}
.stick{width:7px;height:22px;border-radius:4px;background:linear-gradient(180deg,#d59aae,#a8446a)}
.pile span.n{font-family:ui-monospace,monospace;font-size:10px;color:var(--muted)}
footer{width:min(460px,100%);display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;flex-wrap:wrap}
.actions{display:flex;gap:5px;flex-wrap:wrap}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 12px;font-size:11px;cursor:pointer}
button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.4;cursor:default}
.hint{font-size:10px;color:var(--muted);line-height:1.55;max-width:100%;margin-top:8px}
</style></head><body>
<header><div><h1>Nim · 异或的胜负</h1><div class="sub">任选一堆，拿走至少 1 根；拿走最后一根的人赢</div></div><div class="turn" id="turn">轮到你</div></header>
<div id="piles"></div>
<div class="hint" id="hint">先别算。随便走一步，观察电脑怎么回应；输两局后再看提示。</div>
<footer><div class="actions" id="actions"></div><button onclick="reset()">重开</button></footer>
<script>
var piles=[3,5,7],selected=-1,turn='you',done=false,losses=0;
function reset(){piles=[3,5,7];selected=-1;turn='you';done=false;document.getElementById('hint').textContent='先别算。随便走一步，观察电脑怎么回应；输两局后再看提示。';render()}
function render(){var root=document.getElementById('piles');root.innerHTML='';piles.forEach(function(n,i){var p=document.createElement('div');p.className='pile'+(selected===i?' on':'');p.onclick=function(){if(turn!=='you'||done)return;selected=i;render()};p.innerHTML='<b>第 '+(i+1)+' 堆</b><div class="sticks">'+Array.from({length:n}).map(function(){return '<i class="stick"></i>'}).join('')+'</div><span class="n">'+n+' 根</span>';root.appendChild(p)});document.getElementById('turn').textContent=done?'结束':(turn==='you'?'轮到你':'电脑思考中…');var acts=document.getElementById('actions');acts.innerHTML='';for(var k=1;k<=3;k++){var b=document.createElement('button');b.textContent='拿 '+k+' 根';b.disabled=turn!=='you'||done||selected<0||piles[selected]<k;b.onclick=function(kk){return function(){take(kk)}}(k);acts.appendChild(b)}}
function take(k){if(turn!=='you'||done||selected<0)return;var n=Math.min(k,piles[selected]);piles[selected]-=n;selected=-1;if(winCheck())return;turn='ai';render();setTimeout(aiMove,420)}
function winCheck(){var left=piles.reduce(function(a,b){return a+b},0);if(left===0){done=true;var winner=turn==='you'?'你':'电脑';document.getElementById('hint').textContent=(winner==='你'?'你赢了。':'电脑赢了。')+(winner==='电脑'?(' 关键不是拿多少，而是让三堆的异或和为 0。现在三堆是 '+piles.join(' / ')+'。'):' 找到让异或和为 0 的走法，就能一直赢。');render();return true}return false}
function aiMove(){if(done)return;var x=piles.reduce(function(a,b){return a^b},0);var idx=-1,takeN=1;if(x===0){idx=piles.findIndex(function(n){return n>0});takeN=1}else{for(var i=0;i<3;i++){var target=piles[i]^x;if(target<piles[i]){idx=i;takeN=piles[i]-target;break}}}if(idx<0){idx=piles.findIndex(function(n){return n>0});takeN=1}piles[idx]-=takeN;turn='you';document.getElementById('hint').textContent='电脑从第 '+(idx+1)+' 堆拿走 '+takeN+' 根。现在异或和是 '+piles.reduce(function(a,b){return a^b},0)+'。轮到你了。';if(winCheck())return;render()}
render();
</script></body></html>`

export const LIFE_HTML = String.raw`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#faf7f2;--ink:#241f2b;--muted:#7b7286;--line:#e7dfd4;--accent:#a8446a}
*{box-sizing:border-box}body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"PingFang SC",sans-serif;background:var(--bg);color:var(--ink);padding:14px;display:flex;flex-direction:column;align-items:center}
header{width:min(460px,100%);display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px}
h1{font-size:19px;margin:0}.sub{font-size:10.5px;color:var(--muted);margin-top:3px}
.stats{font-size:10px;color:var(--muted);text-align:right;line-height:1.6}.stats b{color:var(--ink)}
canvas{width:min(460px,100%);aspect-ratio:1;border:1px solid var(--line);border-radius:14px;background:#fff;touch-action:none;cursor:crosshair}
footer{width:min(460px,100%);display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:10px;flex-wrap:wrap}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 12px;font-size:11px;cursor:pointer}
button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}
.hint{font-size:10px;color:var(--muted);line-height:1.55;max-width:460px;margin-top:8px}
</style></head><body>
<header><div><h1>生命游戏 · 局部规则长出全局</h1><div class="sub">点格子改初始状态；每个细胞只看周围 8 格</div></div><div class="stats">第 <b id="gen">0</b> 代<br><b id="pop">0</b> 个活细胞</div></header>
<canvas id="cv" width="320" height="320"></canvas>
<footer><span><button class="primary" id="play" onclick="toggle()">播放</button> <button onclick="step()">单步</button> <button onclick="randomize()">随机</button> <button onclick="glider()">滑翔机</button> <button onclick="clearAll()">清空</button></span></footer>
<div class="hint">先预测：一个只有 3 个活细胞的“滑翔机”，5 代之后会整体移动几格？点「滑翔机」再单步观察。</div>
<script>
var N=32,cell=10,cv=document.getElementById('cv'),ctx=cv.getContext('2d'),grid=[],timer=null,gen=0;
function empty(){var a=[];for(var i=0;i<N*N;i++)a.push(0);return a}
function clearAll(){stop();grid=empty();gen=0;draw()}
function randomize(){stop();grid=empty();for(var i=0;i<N*N;i++)grid[i]=Math.random()<0.24?1:0;gen=0;draw()}
function glider(){stop();grid=empty();var ox=4,oy=4;[[1,0],[2,1],[0,2],[1,2],[2,2]].forEach(function(p){grid[(oy+p[1])*N+(ox+p[0])]=1});gen=0;draw()}
function toggle(){if(timer){stop()}else{timer=setInterval(step,140);document.getElementById('play').textContent='暂停'}}
function stop(){if(timer)clearInterval(timer);timer=null;document.getElementById('play').textContent='播放'}
function step(){var next=grid.slice();for(var y=0;y<N;y++)for(var x=0;x<N;x++){var n=0;for(var dy=-1;dy<=1;dy++)for(var dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;var nx=(x+dx+N)%N,ny=(y+dy+N)%N;n+=grid[ny*N+nx]}var alive=grid[y*N+x];next[y*N+x]=(alive?(n===2||n===3?1:0):(n===3?1:0))}grid=next;gen++;draw()}
function draw(){ctx.clearRect(0,0,cv.width,cv.height);var pop=0;for(var y=0;y<N;y++)for(var x=0;x<N;x++){if(grid[y*N+x]){pop++;ctx.fillStyle='#a8446a';ctx.fillRect(x*cell+1,y*cell+1,cell-2,cell-2)}else{ctx.fillStyle='#f3ece2';ctx.fillRect(x*cell,y*cell,cell-1,cell-1)}}document.getElementById('gen').textContent=gen;document.getElementById('pop').textContent=pop}
cv.addEventListener('pointerdown',function(e){var r=cv.getBoundingClientRect();var x=Math.floor((e.clientX-r.left)/r.width*N),y=Math.floor((e.clientY-r.top)/r.height*N);if(x<0||y<0||x>=N||y>=N)return;grid[y*N+x]=grid[y*N+x]?0:1;draw()});
glider();
</script></body></html>`

export const OPEN_SOURCE_GAMES = [
  {
    id: 'open_2048',
    title: '2048：合并策略',
    subtitle: '同一数字合并、每步只生一个新块；先想路线，再动手。',
    concept: '算法 · 状态空间与启发式',
    kind: 'html',
    html: GAME_2048_HTML,
    defaultMode: '',
    openSource: true,
    license: 'MIT',
    author: 'Gabriele Cirulli（原创 2048）；COISLE 独立重写',
    source: 'https://github.com/gabrielecirulli/2048',
    why: '练“看局面再决策”：每一步都不可撤销，适合讲启发式与搜索。',
  },
  {
    id: 'open_hanoi',
    title: '汉诺塔：递归与指数',
    subtitle: '3–7 个盘，最少步数 2^n−1；一次只能动一个盘。',
    concept: '数学 · 递归与指数增长',
    kind: 'html',
    html: HANOI_HTML,
    defaultMode: '',
    openSource: true,
    license: 'Public Domain（经典规则）',
    author: 'Édouard Lucas（1883）；COISLE 独立实现',
    source: 'https://en.wikipedia.org/wiki/Tower_of_Hanoi',
    why: '把“递归”变成手上的动作；盘数每加一，步数几乎翻倍。',
  },
  {
    id: 'open_nim',
    title: 'Nim：异或与必胜态',
    subtitle: '三堆 3/5/7，任选一堆拿；电脑会走最优解。',
    concept: '博弈论 · 异或与不变量',
    kind: 'html',
    html: NIM_HTML,
    defaultMode: '',
    openSource: true,
    license: 'Public Domain（经典规则）',
    author: 'Charles Bouton（1901 分析）；COISLE 独立实现',
    source: 'https://en.wikipedia.org/wiki/Nim',
    why: '先玩再讲：输两局后，异或和才不再是抽象符号。',
  },
  {
    id: 'open_life',
    title: '生命游戏：局部规则',
    subtitle: '点格子、放滑翔机；每个细胞只看周围 8 格。',
    concept: '复杂系统 · 涌现与元胞自动机',
    kind: 'html',
    html: LIFE_HTML,
    defaultMode: '',
    openSource: true,
    license: 'Public Domain（经典规则）',
    author: 'John Conway（1970）；COISLE 独立实现',
    source: 'https://en.wikipedia.org/wiki/Conway%27s_Game_of_Life',
    why: '没有中央指挥，局部规则也能长出移动结构；适合讲涌现。',
  },
]