// ============================================================
// COISLE Labs · 沙箱 HTML 小游戏：开小店 / 当市长
// 纯静态 HTML/CSS/JS。只在 sandbox="allow-scripts" 的 iframe 里运行：
// 无网络、无 same-origin、不读取父页面；通过 coisle.lab/v1 桥上报分数事件。
// 经济学概念：需求随价格下降、成本与库存、预算约束、公共品权衡。
// ============================================================

export const MARKET_GAME_HTML = String.raw`<style>
  .mk { --ok:#2c907c; --bad:#c14b63; --gold:#b7864c; max-width: 720px; margin: 0 auto; }
  .mk-head { display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  .mk-kicker { font: 600 9px/1.5 var(--font-mono, monospace); letter-spacing:.12em; color:var(--ink-2,#857ea0); text-transform:uppercase; }
  .mk-title { margin:2px 0 4px; font: 500 20px/1.3 var(--font-serif, serif); color:var(--ink-0,#241f2b); }
  .mk-sub { margin:0; font-size:12px; line-height:1.6; color:var(--ink-2,#857ea0); }
  .mk-tabs { display:flex; gap:6px; margin:10px 0 8px; }
  .mk-tab { border:1px solid var(--line,rgba(36,31,43,.12)); background:var(--bg-1,#fcfaf6); color:var(--ink-1,#4c4560); border-radius:999px; padding:5px 12px; font-size:12px; cursor:pointer; }
  .mk-tab[aria-selected="true"] { border-color:var(--accent,#b05a6b); background:var(--accent-soft,rgba(168,68,106,.10)); color:var(--accent,#b05a6b); font-weight:600; }
  .mk-grid { display:grid; grid-template-columns: minmax(0,1.05fr) minmax(0,.95fr); gap:10px; }
  @media (max-width:600px){ .mk-grid { grid-template-columns:1fr; } }
  .mk-panel { border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:14px; background:var(--bg-1,#fcfaf6); padding:10px; }
  .mk-stats { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px; }
  .mk-stat { border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:11px; padding:6px 8px; background:var(--bg-2,#f0ece5); }
  .mk-stat span { display:block; font: 600 8.5px/1.4 var(--font-mono, monospace); letter-spacing:.07em; color:var(--ink-2,#857ea0); text-transform:uppercase; }
  .mk-stat b { font: 600 18px/1.2 var(--font-serif, serif); color:var(--ink-0,#241f2b); font-variant-numeric:tabular-nums; }
  .mk-control { display:block; margin:8px 0 2px; font-size:12px; color:var(--ink-1,#4c4560); }
  .mk-control .mk-row { display:flex; justify-content:space-between; gap:8px; align-items:baseline; }
  .mk-control output { font: 600 12px/1 var(--font-mono, monospace); color:var(--accent,#b05a6b); }
  .mk-control input[type=range]{ width:100%; accent-color:var(--accent,#b05a6b); }
  .mk-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
  .mk-btn { border:1px solid var(--line-strong,rgba(36,31,43,.16)); border-radius:999px; background:var(--bg-1,#fcfaf6); color:var(--ink-1,#4c4560); padding:6px 12px; font-size:12px; cursor:pointer; }
  .mk-btn.is-primary { background:var(--accent,#b05a6b); border-color:var(--accent,#b05a6b); color:#fff; font-weight:600; }
  .mk-btn:disabled { opacity:.45; cursor:not-allowed; }
  .mk-chart { width:100%; height:auto; display:block; }
  .mk-chart text { font: 9px var(--font-mono, monospace); fill:var(--ink-2,#857ea0); }
  .mk-log { margin:8px 0 0; padding:8px 10px; border-radius:11px; background:var(--accent-2-soft,rgba(122,99,214,.08)); border:1px solid var(--line,rgba(36,31,43,.12)); font-size:12px; line-height:1.6; color:var(--ink-1,#4c4560); min-height:42px; }
  .mk-log.is-ok { border-color:var(--ok); }
  .mk-log.is-bad { border-color:var(--bad); }
  .mk-goal { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
  .mk-pill { border:1px solid var(--line,rgba(36,31,43,.12)); border-radius:999px; padding:2px 8px; font: 600 9px/1.6 var(--font-mono, monospace); color:var(--ink-2,#857ea0); }
  .mk-pill.is-ok { color:var(--ok); border-color:var(--ok); }
  .mk-pill.is-bad { color:var(--bad); border-color:var(--bad); }
  .mk-learn { margin-top:8px; font-size:11px; line-height:1.6; color:var(--ink-3,#b3adc7); }
  .mk-end { margin-top:8px; padding:10px; border-radius:12px; border:1px dashed var(--line-strong,rgba(36,31,43,.16)); font-size:13px; line-height:1.7; }
</style>
<div class="mk">
  <div class="mk-head">
    <div>
      <div class="mk-kicker">ECONOMICS SANDBOX · 可玩 HTML</div>
      <h2 class="mk-title" id="mk-title">开一家小店</h2>
      <p class="mk-sub" id="mk-sub">目标：14 天把现金从 100 做到 260。定价太高没人买，太低不赚钱；先预测，再拖滑块。</p>
    </div>
    <span class="mk-pill" id="mk-mode-pill">模式：小店</span>
  </div>

  <div class="mk-tabs" role="tablist" aria-label="选择经济游戏">
    <button class="mk-tab" role="tab" id="tab-shop" aria-selected="true" data-mode="shop">开小店</button>
    <button class="mk-tab" role="tab" id="tab-mayor" aria-selected="false" data-mode="mayor">当市长</button>
  </div>

  <section id="mk-shop">
    <div class="mk-stats" aria-live="polite">
      <div class="mk-stat"><span>现金</span><b id="s-cash">100</b></div>
      <div class="mk-stat"><span>第几天</span><b id="s-day">1 / 14</b></div>
      <div class="mk-stat"><span>今日利润</span><b id="s-profit">—</b></div>
    </div>
    <div class="mk-grid" style="margin-top:8px">
      <div class="mk-panel">
        <label class="mk-control">售价
          <span class="mk-row"><span>价格越高，需求越低</span><output id="o-price">8 元</output></span>
          <input id="i-price" type="range" min="2" max="18" step="1" value="8">
        </label>
        <label class="mk-control">进货量
          <span class="mk-row"><span>进价 4 元 / 件，现金不够会提示</span><output id="o-stock">25 件</output></span>
          <input id="i-stock" type="range" min="0" max="60" step="1" value="25">
        </label>
        <div class="mk-actions">
          <button class="mk-btn is-primary" id="b-run">进货并营业一天</button>
          <button class="mk-btn" id="b-reset">重新开店</button>
        </div>
        <p class="mk-log" id="s-log">先猜：价格调到 8 元、进货 25 件，今天能赚钱吗？然后按下按钮验证。</p>
        <div class="mk-goal">
          <span class="mk-pill" id="s-goal">目标：现金 ≥ 260</span>
          <span class="mk-pill" id="s-demand">预计需求 —</span>
        </div>
        <p class="mk-learn">概念：需求曲线向下倾斜；利润 = 售价 × 卖出 − 进价 × 进货 − 固定成本。库存卖不掉就是沉没成本。</p>
      </div>
      <div class="mk-panel">
        <svg class="mk-chart" id="s-chart" viewBox="0 0 330 190" role="img" aria-label="需求曲线与当前价格"></svg>
        <p class="mk-learn" id="s-hint">拖动价格，蓝色需求曲线上的点会实时移动。</p>
      </div>
    </div>
    <div class="mk-end" id="s-end" hidden></div>
  </section>

  <section id="mk-mayor" hidden>
    <div class="mk-stats" aria-live="polite">
      <div class="mk-stat"><span>年份</span><b id="m-year">1 / 3</b></div>
      <div class="mk-stat"><span>满意度</span><b id="m-score">50</b></div>
      <div class="mk-stat"><span>已用预算</span><b id="m-budget">0 / 100</b></div>
    </div>
    <div class="mk-grid" style="margin-top:8px">
      <div class="mk-panel">
        <label class="mk-control">教育
          <span class="mk-row"><span>长期回报高，短期见效慢</span><output id="o-edu">30</output></span>
          <input id="i-edu" type="range" min="0" max="100" step="5" value="30">
        </label>
        <label class="mk-control">道路
          <span class="mk-row"><span>立刻改善通勤，但会挤占其他预算</span><output id="o-road">30</output></span>
          <input id="i-road" type="range" min="0" max="100" step="5" value="30">
        </label>
        <label class="mk-control">公园与医院
          <span class="mk-row"><span>提升满意度，边际收益会递减</span><output id="o-park">20</output></span>
          <input id="i-park" type="range" min="0" max="100" step="5" value="20">
        </label>
        <div class="mk-actions">
          <button class="mk-btn is-primary" id="b-year">执政一年</button>
          <button class="mk-btn" id="b-mayor-reset">重新竞选</button>
        </div>
        <p class="mk-log" id="m-log">先预测：教育 30 / 道路 30 / 公园 20，总预算刚好 80，这一年满意度会升还是降？</p>
        <div class="mk-goal"><span class="mk-pill" id="m-goal">目标：三年后满意度 ≥ 75</span></div>
        <p class="mk-learn">概念：预算约束下的权衡取舍；公共品的边际收益递减；短期与长期目标冲突。</p>
      </div>
      <div class="mk-panel">
        <svg class="mk-chart" id="m-chart" viewBox="0 0 330 190" role="img" aria-label="预算分配与满意度"></svg>
        <p class="mk-learn" id="m-hint">每项预算的边际收益不同；把钱全押在一项上，收益会递减。</p>
      </div>
    </div>
    <div class="mk-end" id="m-end" hidden></div>
  </section>
</div>
<script>
(function () {
  var TOKEN = 'coisle.lab/v1';
  function emit(name, payload) {
    try { if (window.__coisleLab) window.__coisleLab.emit(name, payload); } catch (e) {}
  }
  function el(id) { return document.getElementById(id); }
  function money(n) { return Math.round(n) + ' 元'; }

  // ---------------- 小店 ----------------
  var shop = { cash: 100, day: 1, price: 8, stock: 25, profit: null, sold: 0, demand: 0, finished: false };
  var SHOP_DAYS = 14, SHOP_TARGET = 260;

  function demandAt(price) {
    // 线性需求 + 小幅随机：价格 8 时约 50 件。
    return Math.max(0, Math.round(110 - 7.5 * price));
  }

  function drawShopChart() {
    var svg = el('s-chart');
    var W = 330, H = 190, L = 34, R = 12, T = 16, B = 30;
    var pw = W - L - R, ph = H - T - B;
    var maxP = 18, maxQ = 110;
    var x = function (q) { return L + (q / maxQ) * pw; };
    var y = function (p) { return T + ph - (p / maxP) * ph; };
    var path = '';
    for (var p = 0; p <= maxP; p += 0.25) {
      var q = demandAt(p);
      path += (path ? 'L' : 'M') + x(q).toFixed(1) + ',' + y(p).toFixed(1) + ' ';
    }
    var q0 = demandAt(shop.price);
    var dots = '<circle cx="' + x(q0).toFixed(1) + '" cy="' + y(shop.price).toFixed(1) + '" r="4.5" fill="var(--accent,#b05a6b)"></circle>' +
      '<line x1="' + x(q0).toFixed(1) + '" x2="' + x(q0).toFixed(1) + '" y1="' + y(shop.price).toFixed(1) + '" y2="' + (T + ph) + '" stroke="var(--accent,#b05a6b)" stroke-dasharray="3 4"></line>' +
      '<line x1="' + L + '" x2="' + x(q0).toFixed(1) + '" y1="' + y(shop.price).toFixed(1) + '" y2="' + y(shop.price).toFixed(1) + '" stroke="var(--accent,#b05a6b)" stroke-dasharray="3 4"></line>';
    var grid = '';
    for (var i = 0; i <= 3; i += 1) {
      var gy = T + (ph / 3) * i;
      grid += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '" stroke="var(--line,rgba(36,31,43,.12))"></line>';
    }
    svg.innerHTML = grid +
      '<path d="' + path + '" fill="none" stroke="var(--sem-info,#4d7fb5)" stroke-width="2.4" stroke-linecap="round"></path>' + dots +
      '<text x="' + L + '" y="' + (H - 8) + '">需求数量 q</text>' +
      '<text x="' + (W - R) + '" y="' + (H - 8) + '" text-anchor="end">价格 p</text>' +
      '<text x="' + x(q0).toFixed(1) + '" y="' + Math.max(10, y(shop.price) - 8).toFixed(1) + '" text-anchor="middle">' + q0 + ' 件 @ ' + shop.price + ' 元</text>';
  }

  function refreshShop() {
    el('o-price').textContent = shop.price + ' 元';
    el('o-stock').textContent = shop.stock + ' 件';
    el('s-cash').textContent = money(shop.cash);
    el('s-day').textContent = Math.min(shop.day, SHOP_DAYS) + ' / ' + SHOP_DAYS;
    el('s-profit').textContent = shop.profit == null ? '—' : money(shop.profit);
    var q = demandAt(shop.price);
    el('s-demand').textContent = '预计需求 ' + q + ' 件';
    var goal = el('s-goal');
    goal.textContent = '目标：现金 ≥ ' + SHOP_TARGET;
    goal.className = 'mk-pill ' + (shop.cash >= SHOP_TARGET ? 'is-ok' : 'is-bad');
    drawShopChart();
    if (!shop.finished) {
      el('s-log').textContent = shop.profit == null
        ? '先猜：价格 ' + shop.price + ' 元、进货 ' + shop.stock + ' 件，今天能赚钱吗？然后按下按钮验证。'
        : (shop.profit >= 0 ? '今天赚了 ' + money(shop.profit) + '。' : '今天亏了 ' + money(Math.abs(shop.profit)) + '。') +
          ' 需求约 ' + shop.demand + ' 件，卖出 ' + shop.sold + ' 件' + (shop.stock > shop.sold ? '，剩 ' + (shop.stock - shop.sold) + ' 件库存报废。' : '，刚好卖完。') +
          ' 想一想：提价 1 元会少卖多少件？';
      el('s-log').className = 'mk-log ' + (shop.profit >= 0 ? 'is-ok' : 'is-bad');
    }
  }

  function runShopDay() {
    if (shop.finished) return;
    var buyCost = shop.stock * 4;
    if (buyCost > shop.cash) {
      el('s-log').textContent = '现金不够进 ' + shop.stock + ' 件（需要 ' + money(buyCost) + '，你只有 ' + money(shop.cash) + '）。先把进货量调小。';
      el('s-log').className = 'mk-log is-bad';
      return;
    }
    shop.cash -= buyCost;
    var noise = Math.round((Math.random() - 0.5) * 8);
    shop.demand = Math.max(0, demandAt(shop.price) + noise);
    shop.sold = Math.min(shop.stock, shop.demand);
    shop.profit = shop.sold * shop.price - buyCost - 10;
    shop.cash += shop.sold * shop.price - 10;
    emit('day', { day: shop.day, profit: shop.profit, cash: shop.cash, price: shop.price, stock: shop.stock, sold: shop.sold });
    shop.day += 1;
    if (shop.day > SHOP_DAYS || shop.cash <= 0) {
      shop.finished = true;
      var win = shop.cash >= SHOP_TARGET;
      var end = el('s-end');
      end.hidden = false;
      end.innerHTML = '<b>' + (win ? '过关：' : '这局结束：') + '</b> 14 天后现金 ' + money(shop.cash) + '，目标 ' + SHOP_TARGET + ' 元。' +
        (win ? ' 你已经摸到“需求 × 价格 − 成本”的手感。' : ' 试着把价格往下调 1–2 元、或减少一次进货量，再开一局。') +
        '<br><span style="color:var(--ink-2,#857ea0)">复盘：利润最高的价格不是最贵的价格，而是“卖得掉”和“单价”共同决定的那一点。</span>';
      el('b-run').disabled = true;
      emit('game-over', { mode: 'shop', cash: shop.cash, win: win });
    }
    refreshShop();
  }

  // ---------------- 市长 ----------------
  var mayor = { year: 1, score: 50, budget: 80, finished: false };

  function mayorAlloc() {
    return {
      edu: Number(el('i-edu').value),
      road: Number(el('i-road').value),
      park: Number(el('i-park').value),
    };
  }
  function drawMayorChart() {
    var a = mayorAlloc();
    var total = a.edu + a.road + a.park;
    var rows = [
      { k: '教育', v: a.edu, c: 'var(--sem-info,#4d7fb5)' },
      { k: '道路', v: a.road, c: 'var(--gold,#b7864c)' },
      { k: '公园/医院', v: a.park, c: 'var(--sem-mastered,#2c907c)' },
    ];
    var html = '';
    rows.forEach(function (row, i) {
      var y = 26 + i * 42;
      html += '<text x="8" y="' + (y + 4) + '">' + row.k + '</text>' +
        '<rect x="74" y="' + (y - 8) + '" width="200" height="16" rx="8" fill="var(--bg-2,#f0ece5)"></rect>' +
        '<rect x="74" y="' + (y - 8) + '" width="' + Math.max(2, row.v * 2) + '" height="16" rx="8" fill="' + row.c + '"></rect>' +
        '<text x="282" y="' + (y + 4) + '">' + row.v + '</text>';
    });
    html += '<line x1="8" y1="158" x2="322" y2="158" stroke="var(--line,rgba(36,31,43,.12))"></line>' +
      '<text x="8" y="180">总预算 ' + total + ' / 100' + (total > 100 ? '（超支！）' : '') + '</text>';
    el('m-chart').innerHTML = html;
  }
  function refreshMayor() {
    var a = mayorAlloc();
    var total = a.edu + a.road + a.park;
    mayor.budget = total;
    el('o-edu').textContent = a.edu;
    el('o-road').textContent = a.road;
    el('o-park').textContent = a.park;
    el('m-year').textContent = Math.min(mayor.year, 3) + ' / 3';
    el('m-score').textContent = mayor.score;
    el('m-budget').textContent = total + ' / 100';
    var goal = el('m-goal');
    goal.textContent = '目标：三年后满意度 ≥ 75';
    goal.className = 'mk-pill ' + (mayor.score >= 75 ? 'is-ok' : total > 100 ? 'is-bad' : '');
    if (!mayor.finished && total <= 100) {
      el('m-log').textContent = '当前分配：教育 ' + a.edu + ' / 道路 ' + a.road + ' / 公园 ' + a.park + '。先预测这一年满意度会升还是降，再点“执政一年”。';
      el('m-log').className = 'mk-log';
    }
    drawMayorChart();
  }
  function runMayorYear() {
    if (mayor.finished) return;
    var a = mayorAlloc();
    var total = a.edu + a.road + a.park;
    if (total > 100) {
      el('m-log').textContent = '预算超支 ' + (total - 100) + '：先把三项加起来压到 100 以内，再执政。';
      el('m-log').className = 'mk-log is-bad';
      return;
    }
    // 边际收益递减：每项都用 sqrt 形状模拟。
    var gain = 2.2 * Math.sqrt(a.edu) + 1.8 * Math.sqrt(a.road) + 2.0 * Math.sqrt(a.park) - 0.35 * total;
    gain = Math.round(gain + (Math.random() - 0.5) * 4);
    mayor.score = Math.max(0, Math.min(100, mayor.score + gain));
    emit('year', { year: mayor.year, score: mayor.score, alloc: a, delta: gain });
    el('m-log').textContent = '这一年满意度变化 ' + (gain >= 0 ? '+' : '') + gain + '，现在 ' + mayor.score + '。' +
      (gain < 4 ? ' 钱太分散或押错重点，边际收益已经变低。' : ' 这一组分配打中了短板。');
    el('m-log').className = 'mk-log ' + (gain >= 0 ? 'is-ok' : 'is-bad');
    mayor.year += 1;
    if (mayor.year > 3) {
      mayor.finished = true;
      var win = mayor.score >= 75;
      var end = el('m-end');
      end.hidden = false;
      end.innerHTML = '<b>' + (win ? '连任成功：' : '任期结束：') + '</b> 三年后满意度 ' + mayor.score + '，目标 75。' +
        (win ? ' 你做到了在预算约束下权衡短期与长期。' : ' 试着把一部分预算从“立刻见效”的项目挪到教育/医院，下一轮再试。') +
        '<br><span style="color:var(--ink-2,#857ea0)">复盘：预算只有 100，任何一项多拿 1 元，都意味着另一项少 1 元；这就是机会成本。</span>';
      el('b-year').disabled = true;
      emit('game-over', { mode: 'mayor', score: mayor.score, win: win });
    }
    refreshMayor();
  }

  // ---------------- 交互绑定 ----------------
  function setMode(mode) {
    var shopOn = mode !== 'mayor';
    el('tab-shop').setAttribute('aria-selected', shopOn ? 'true' : 'false');
    el('tab-mayor').setAttribute('aria-selected', shopOn ? 'false' : 'true');
    el('mk-shop').hidden = !shopOn;
    el('mk-mayor').hidden = shopOn;
    el('mk-title').textContent = shopOn ? '开一家小店' : '当一年市长';
    el('mk-sub').textContent = shopOn
      ? '目标：14 天把现金从 100 做到 260。定价太高没人买，太低不赚钱；先预测，再拖滑块。'
      : '目标：三年内把市民满意度做到 75 以上。预算只有 100，先预测，再分配。';
    el('mk-mode-pill').textContent = '模式：' + (shopOn ? '小店' : '市长');
    emit('mode', { mode: shopOn ? 'shop' : 'mayor' });
  }

  el('tab-shop').addEventListener('click', function () { setMode('shop'); });
  el('tab-mayor').addEventListener('click', function () { setMode('mayor'); });
  el('i-price').addEventListener('input', function (e) { shop.price = Number(e.target.value); refreshShop(); emit('control', { id: 'price', value: shop.price }); });
  el('i-stock').addEventListener('input', function (e) { shop.stock = Number(e.target.value); refreshShop(); emit('control', { id: 'stock', value: shop.stock }); });
  el('b-run').addEventListener('click', runShopDay);
  el('b-reset').addEventListener('click', function () {
    shop = { cash: 100, day: 1, price: 8, stock: 25, profit: null, sold: 0, demand: 0, finished: false };
    el('i-price').value = 8; el('i-stock').value = 25;
    el('s-end').hidden = true; el('b-run').disabled = false;
    refreshShop(); emit('reset', { mode: 'shop' });
  });
  el('i-edu').addEventListener('input', refreshMayor);
  el('i-road').addEventListener('input', refreshMayor);
  el('i-park').addEventListener('input', refreshMayor);
  el('b-year').addEventListener('click', runMayorYear);
  el('b-mayor-reset').addEventListener('click', function () {
    mayor = { year: 1, score: 50, budget: 80, finished: false };
    el('i-edu').value = 30; el('i-road').value = 30; el('i-park').value = 20;
    el('m-end').hidden = true; el('b-year').disabled = false;
    refreshMayor(); emit('reset', { mode: 'mayor' });
  });

  refreshShop();
  refreshMayor();
  setMode(/^mayor$/i.test('__MODE__') ? 'mayor' : 'shop');
})();
</script>`

export default MARKET_GAME_HTML