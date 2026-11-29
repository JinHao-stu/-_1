// ============================================================
// COISLE Labs · 沙箱 HTML 小游戏：弹球板挑战
// 有限小球、目标槽、得分与分布反馈。纯 Canvas，无网络、无外链。
// 概念：单颗球的落点很难预测，但很多颗球叠起来就是稳定的分布；
// 目标槽的概率由二项分布决定，不是“运气好不好”。
// ============================================================

export const PLINKO_CHALLENGE_HTML = String.raw`<style>
  .pk { max-width: 680px; margin: 0 auto; }
  .pk-head { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; flex-wrap:wrap; }
  .pk-kicker { font: 600 9px/1.5 var(--font-mono, monospace); letter-spacing:.12em; color:var(--ink-2,#857ea0); text-transform:uppercase; }
  .pk-title { margin:2px 0 4px; font: 500 20px/1.3 var(--font-serif, serif); color:var(--ink-0,#241f2b); }
  .pk-sub { margin:0; font-size:12px; line-height:1.6; color:var(--ink-2,#857ea0); }
  .pk-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; margin:9px 0; }
  @media (max-width:520px){ .pk-stats { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  .pk-stat { border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:11px; padding:6px 8px; background:var(--bg-2,#f0ece5); }
  .pk-stat span { display:block; font: 600 8.5px/1.4 var(--font-mono, monospace); letter-spacing:.07em; color:var(--ink-2,#857ea0); text-transform:uppercase; }
  .pk-stat b { font: 600 18px/1.2 var(--font-serif, serif); color:var(--ink-0,#241f2b); font-variant-numeric:tabular-nums; }
  .pk-stage { position:relative; border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:14px; background:var(--bg-1,#fcfaf6); padding:6px; }
  .pk-canvas { width:100%; height:auto; display:block; border-radius:10px; background:linear-gradient(180deg,var(--bg-2,#f0ece5),var(--bg-1,#fcfaf6)); touch-action:manipulation; }
  .pk-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:9px; }
  .pk-btn { border:1px solid var(--line-strong,rgba(36,31,43,.16)); border-radius:999px; background:var(--bg-1,#fcfaf6); color:var(--ink-1,#4c4560); padding:6px 12px; font-size:12px; cursor:pointer; }
  .pk-btn.is-primary { background:var(--accent,#b05a6b); border-color:var(--accent,#b05a6b); color:#fff; font-weight:600; }
  .pk-btn:disabled { opacity:.45; cursor:not-allowed; }
  .pk-log { margin:8px 0 0; padding:8px 10px; border-radius:11px; background:var(--accent-2-soft,rgba(122,99,214,.08)); border:1px solid var(--line,rgba(36,31,43,.12)); font-size:12px; line-height:1.6; color:var(--ink-1,#4c4560); min-height:42px; }
  .pk-log.is-ok { border-color:var(--sem-mastered,#2c907c); }
  .pk-log.is-bad { border-color:var(--sem-warn,#c14b63); }
  .pk-foot { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
  .pk-pill { border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:999px; padding:2px 8px; font: 600 9px/1.6 var(--font-mono, monospace); color:var(--ink-2,#857ea0); }
  .pk-pill.is-ok { color:var(--sem-mastered,#2c907c); border-color:var(--sem-mastered,#2c907c); }
  .pk-pill.is-bad { color:var(--sem-warn,#c14b63); border-color:var(--sem-warn,#c14b63); }
  .pk-learn { margin-top:7px; font-size:11px; line-height:1.6; color:var(--ink-3,#b3adc7); }
</style>
<div class="pk">
  <div class="pk-head">
    <div>
      <div class="pk-kicker">PLINKO CHALLENGE · 可玩 HTML</div>
      <h2 class="pk-title">弹球板挑战</h2>
      <p class="pk-sub">目标槽会亮起。每次投球前先预测落点，再投；进目标槽 +10 分，相邻槽 +5 分。有限小球，够到目标分就过关。</p>
    </div>
  </div>
  <div class="pk-stats" aria-live="polite">
    <div class="pk-stat"><span>得分</span><b id="pk-score">0</b></div>
    <div class="pk-stat"><span>剩余球</span><b id="pk-left">15</b></div>
    <div class="pk-stat"><span>目标槽</span><b id="pk-target">5</b></div>
    <div class="pk-stat"><span>命中</span><b id="pk-hits">0</b></div>
  </div>
  <div class="pk-stage">
    <canvas class="pk-canvas" id="pk-canvas" width="420" height="390" role="img" aria-label="弹球板：球从顶部落下，经过钉子进入底部槽位"></canvas>
  </div>
  <div class="pk-actions">
    <button class="pk-btn is-primary" id="pk-drop">投一颗球</button>
    <button class="pk-btn" id="pk-fast">快速投完</button>
    <button class="pk-btn" id="pk-reset">重开一局</button>
  </div>
  <p class="pk-log" id="pk-log">先预测：目标槽在中间偏右。你觉得 15 颗球里能进几颗？然后点“投一颗球”。</p>
  <div class="pk-foot">
    <span class="pk-pill" id="pk-goal">目标分：30</span>
    <span class="pk-pill" id="pk-mean">平均落点 —</span>
    <span class="pk-pill" id="pk-sd">标准差 —</span>
  </div>
  <p class="pk-learn">概念：每颗球的路径都随机，单颗很难猜；但很多颗球落在槽里的频率会稳定成二项分布。中间槽概率高，边缘槽概率低——所以“瞄准中间”通常比“赌边缘”更稳。</p>
</div>
<script>
(function () {
  var ROWS = __ROWS__;
  var BALLS = __BALLS__;
  var TARGET_SCORE = __TARGET_SCORE__;
  var canvas = document.getElementById('pk-canvas');
  var ctx = canvas.getContext('2d');
  var W = canvas.width, H = canvas.height;
  var PAD = 18;
  var slotCount = ROWS + 1;
  var slotW = (W - PAD * 2) / slotCount;
  var top = 42;
  var binTop = H - 92;
  var rowGap = (binTop - top - 24) / ROWS;
  var state = { score: 0, left: BALLS, hits: 0, target: 5, running: false, balls: [], landed: [], finished: false };
  var raf = null;
  function emit(name, payload) { try { if (window.__coisleLab) window.__coisleLab.emit(name, payload); } catch (e) {} }
  function $(id) { return document.getElementById(id); }
  function pegX(row, col) { return W / 2 + (col - row / 2) * (slotW); }
  function pegY(row) { return top + row * rowGap; }
  function slotX(i) { return PAD + slotW * (i + 0.5); }
  function targetName() { return state.target; }

  function drawBoard() {
    ctx.clearRect(0, 0, W, H);
    // 背景网格
    ctx.strokeStyle = 'rgba(120,110,140,.10)';
    ctx.lineWidth = 1;
    for (var gy = top; gy < binTop; gy += 36) {
      ctx.beginPath(); ctx.moveTo(PAD, gy); ctx.lineTo(W - PAD, gy); ctx.stroke();
    }
    // 钉子
    for (var r = 0; r < ROWS; r += 1) {
      for (var c = 0; c <= r; c += 1) {
        ctx.beginPath();
        ctx.arc(pegX(r, c), pegY(r), 3.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(120,110,140,.55)';
        ctx.fill();
      }
    }
    // 槽位
    var counts = new Array(slotCount).fill(0);
    state.landed.forEach(function (i) { counts[i] += 1; });
    var maxCount = Math.max(1, Math.max.apply(null, counts));
    for (var i = 0; i < slotCount; i += 1) {
      var x = PAD + i * slotW;
      var isTarget = i === state.target;
      var h = (counts[i] / maxCount) * 48;
      ctx.fillStyle = isTarget ? 'rgba(176,90,107,.22)' : 'rgba(77,127,181,.14)';
      ctx.fillRect(x + 2, binTop - 48, slotW - 4, 48);
      ctx.fillStyle = isTarget ? '#b05a6b' : 'rgba(77,127,181,.72)';
      ctx.fillRect(x + 4, binTop - h, slotW - 8, h);
      ctx.fillStyle = isTarget ? '#b05a6b' : 'rgba(120,110,140,.9)';
      ctx.font = '600 10px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif');
      ctx.textAlign = 'center';
      ctx.fillText(String(counts[i] || ''), slotX(i), binTop + 14);
      ctx.fillStyle = isTarget ? '#b05a6b' : 'rgba(120,110,140,.6)';
      ctx.fillText(String(i), slotX(i), binTop + 30);
    }
    // 目标标签
    ctx.fillStyle = '#b05a6b';
    ctx.font = '600 11px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif');
    ctx.textAlign = 'center';
    ctx.fillText('目标槽 ' + state.target, slotX(state.target), binTop - 56);
    // 小球
    state.balls.forEach(function (ball) {
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = ball.hit ? '#2c907c' : '#b05a6b';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.75)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    });
  }

  function makePath() {
    var path = [{ x: W / 2 + (Math.random() - 0.5) * slotW * 0.6, y: 8, row: -1 }];
    var pos = 0;
    for (var r = 0; r < ROWS; r += 1) {
      pos += Math.random() < 0.5 ? 0 : 1; // 0 = 左，1 = 右
      path.push({ x: pegX(r, pos), y: pegY(r) + 2, row: r });
    }
    path.push({ x: slotX(pos), y: binTop, row: ROWS });
    return { path: path, slot: pos };
  }

  function animateBall(ball, onDone) {
    var started = performance.now();
    var duration = 760 + Math.random() * 220;
    function step(now) {
      var t = Math.min(1, (now - started) / duration);
      var eased = t * t * (3 - 2 * t);
      var seg = eased * (ball.path.length - 1);
      var i = Math.min(ball.path.length - 2, Math.floor(seg));
      var f = seg - i;
      var a = ball.path[i], b = ball.path[i + 1];
      ball.x = a.x + (b.x - a.x) * f;
      ball.y = a.y + (b.y - a.y) * f;
      drawBoard();
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        ball.x = slotX(ball.slot);
        ball.y = binTop;
        onDone();
      }
    }
    raf = requestAnimationFrame(step);
  }

  function dropOne(auto) {
    if (state.finished || state.running || state.left <= 0) return;
    state.running = true;
    var made = makePath();
    var ball = { x: made.path[0].x, y: made.path[0].y, path: made.path, slot: made.slot, hit: false };
    state.balls.push(ball);
    $('pk-drop').disabled = true;
    $('pk-fast').disabled = true;
    animateBall(ball, function () {
      var dist = Math.abs(ball.slot - state.target);
      var gain = dist === 0 ? 10 : dist === 1 ? 5 : 0;
      ball.hit = gain > 0;
      state.score += gain;
      state.left -= 1;
      state.landed.push(ball.slot);
      if (gain > 0) state.hits += 1;
      var msg;
      if (gain === 10) msg = '正中目标槽 ' + state.target + '！+10 分。';
      else if (gain === 5) msg = '差一格，+5 分。相邻槽也算部分命中。';
      else msg = '落在槽 ' + ball.slot + '，这次 0 分。单颗球就是很难猜。';
      $('pk-log').textContent = msg + ' 已投 ' + (BALLS - state.left) + '/' + BALLS + ' 颗，当前 ' + state.score + ' 分。';
      $('pk-log').className = 'pk-log ' + (gain > 0 ? 'is-ok' : 'is-bad');
      state.running = false;
      setTimeout(function () { state.balls = state.balls.filter(function (b) { return b !== ball; }); drawBoard(); }, 220);
      updateStats();
      emit('ball', { slot: ball.slot, target: state.target, gain: gain, score: state.score, left: state.left });
      if (state.left <= 0 || state.score >= TARGET_SCORE) {
        finishGame();
      } else {
        $('pk-drop').disabled = false;
        $('pk-fast').disabled = false;
        if (auto) setTimeout(function () { dropOne(true); }, 240);
      }
    });
  }

  function updateStats() {
    $('pk-score').textContent = state.score;
    $('pk-left').textContent = state.left;
    $('pk-target').textContent = state.target;
    $('pk-hits').textContent = state.hits;
    var goal = $('pk-goal');
    goal.textContent = '目标分：' + TARGET_SCORE;
    goal.className = 'pk-pill ' + (state.score >= TARGET_SCORE ? 'is-ok' : '');
    if (state.landed.length) {
      var mean = state.landed.reduce(function (a, b) { return a + b; }, 0) / state.landed.length;
      var variance = state.landed.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / state.landed.length;
      $('pk-mean').textContent = '平均落点 ' + mean.toFixed(2);
      $('pk-sd').textContent = '标准差 ' + Math.sqrt(variance).toFixed(2);
    } else {
      $('pk-mean').textContent = '平均落点 —';
      $('pk-sd').textContent = '标准差 —';
    }
  }

  function finishGame() {
    state.finished = true;
    $('pk-drop').disabled = true;
    $('pk-fast').disabled = true;
    var win = state.score >= TARGET_SCORE;
    var msg = (win ? '过关！' : '这一局结束：') + ' 得分 ' + state.score + ' / 目标 ' + TARGET_SCORE + '，命中 ' + state.hits + ' 颗。';
    msg += win
      ? ' 你不是靠“猜中每颗球”，而是靠目标槽本身概率高 + 投够数量。'
      : ' 试着重开一局，把目标槽留在中间；或者先观察分布，再决定要不要赌边缘。';
    $('pk-log').textContent = msg;
    $('pk-log').className = 'pk-log ' + (win ? 'is-ok' : 'is-bad');
    emit('game-over', { score: state.score, hits: state.hits, win: win, target: state.target });
  }

  function reset() {
    if (raf) cancelAnimationFrame(raf);
    state = { score: 0, left: BALLS, hits: 0, target: 3 + Math.floor(Math.random() * 4), running: false, balls: [], landed: [], finished: false };
    $('pk-drop').disabled = false;
    $('pk-fast').disabled = false;
    $('pk-log').textContent = '新一局：目标槽亮在 ' + state.target + '。先预测：15 颗球里能进几颗？';
    $('pk-log').className = 'pk-log';
    updateStats();
    drawBoard();
    emit('reset', { target: state.target });
  }

  $('pk-drop').addEventListener('click', function () { dropOne(false); });
  $('pk-fast').addEventListener('click', function () { dropOne(true); });
  $('pk-reset').addEventListener('click', reset);

  reset();
  window.addEventListener('resize', drawBoard);
})();
</script>`

export default PLINKO_CHALLENGE_HTML