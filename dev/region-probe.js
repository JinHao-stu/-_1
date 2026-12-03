/*
 * 自治区传输探针（由 dev/region-sync.mjs 注入上游入口 HTML 的 <head> 开头）
 * ------------------------------------------------------------
 * 为什么要它：云上自治区界面一直显示「仍然无法连接」，我连着三次根据上游源码推断原因
 * （WS 优先 → 该构建里恒 false；502 → 修好但提示仍在；500 重试风暴 → 修好仍在），
 * 全都被实测推翻。第四次再猜就是不诚实，所以这里只做一个事实采集器。
 *
 * 两个必须注意的实现约束：
 *  1. 它必须是**普通脚本且排在应用模块之前**——上游在模块初始化时就把
 *     globalThis.EventSource / WebSocket 取成了局部常量，模块跑完再替换已经太晚；
 *  2. 记录一律用 addEventListener，不能赋值 onopen/onerror——那几个属性会被应用自己覆盖。
 *
 * 采集结果放在 window.__coisleLive，宿主（RegionView）同源可读，
 * 部署后可以直接读出"应用到底有没有开事件流、开的是哪个 URL、收到几帧、错了几次"。
 */
window.__coisleLive = { es: [], ws: [], t0: Date.now() }

;(function () {
  var L = window.__coisleLive

  var ES = window.EventSource
  if (typeof ES === 'function') {
    var WrappedSource = function (url, options) {
      var rec = { url: String(url), opened: false, errors: 0, msgs: 0, at: Math.round(Date.now() - L.t0) }
      L.es.push(rec)
      var source = new ES(url, options)
      source.addEventListener('open', function () { rec.opened = true; rec.state = source.readyState })
      source.addEventListener('error', function () { rec.errors += 1; rec.state = source.readyState })
      source.addEventListener('message', function (event) {
        rec.msgs += 1
        rec.state = source.readyState
        if (rec.sample === undefined) rec.sample = String(event.data).slice(0, 120)
      })
      return source
    }
    WrappedSource.prototype = ES.prototype
    WrappedSource.CONNECTING = ES.CONNECTING
    WrappedSource.OPEN = ES.OPEN
    WrappedSource.CLOSED = ES.CLOSED
    window.EventSource = WrappedSource
  }

  var WS = window.WebSocket
  if (typeof WS === 'function') {
    var WrappedSocket = function (url, protocols) {
      var rec = { url: String(url), opened: false, errors: 0, msgs: 0, at: Math.round(Date.now() - L.t0) }
      L.ws.push(rec)
      /*
       * 部署形态不支持 WS 升级时，让事件 socket 的**构造函数**直接抛错。
       * 这不是随手糊的：上游 live-events.ts 只在构造抛错那条路径里调用 socketMissed()
       * （`catch { socketMissed(); ... }`），而 WS 连接失败走 onerror → connectionLost，
       * 那条路不会回退。实测云上 20 秒内 es 始终为空、只有 wss 失败一次，正是这个原因。
       * 抛错让它走自己写好的回退："a proxy that blocks upgrades … falls back to the
       * event stream for good"，之后事件流由我们已实现的 SSE 端点提供。
       * 只针对事件流本身，不动语音/浏览器桌面等其它 socket 用途。
       */
      if (/\/region\/api\/events(\?|$)/.test(rec.url) && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        rec.refused = true
        throw new Error('event socket transport unavailable in this deployment')
      }
      var socket = new WS(url, protocols)
      socket.addEventListener('open', function () { rec.opened = true })
      socket.addEventListener('error', function () { rec.errors += 1 })
      socket.addEventListener('close', function () { rec.closed = true })
      socket.addEventListener('message', function (event) {
        rec.msgs += 1
        if (rec.sample === undefined) rec.sample = String(event.data).slice(0, 120)
      })
      return socket
    }
    WrappedSocket.prototype = WS.prototype
    WrappedSocket.CONNECTING = WS.CONNECTING
    WrappedSocket.OPEN = WS.OPEN
    WrappedSocket.CLOSED = WS.CLOSED
    window.WebSocket = WrappedSocket
  }
})()
