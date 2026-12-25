let port = null
const state = { frames: [], disconnected: null }
let sequence = 0

globalThis.poc = {
  state,
  connect(host, hello, timeoutMs = 15000) {
    state.frames.length = 0
    state.disconnected = null
    const started = performance.now()
    port = chrome.runtime.connectNative(host)
    return new Promise((resolve) => {
      const finish = (result) => resolve({ ...result, ms: Math.round(performance.now() - started) })
      port.onMessage.addListener((message) => {
        state.frames.push(message)
        if (message.type === 'hello_ok') finish({ ok: true, hello: message })
        // 客户端经本机组件转来的页面请求
        if (message.method && message.id !== undefined) port.postMessage({ jsonrpc: '2.0', id: message.id, result: { skills: [], echo: message.method, params: message.params } })
      })
      port.onDisconnect.addListener(() => {
        state.disconnected = chrome.runtime.lastError?.message ?? 'disconnected'
        finish({ ok: false, error: state.disconnected })
      })
      port.postMessage(hello)
      setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs)
    })
  },
  call(method, params, timeoutMs = 30000) {
    const id = `poc-${++sequence}`
    port.postMessage({ jsonrpc: '2.0', id, method, params })
    const end = Date.now() + timeoutMs
    return new Promise((resolve) => {
      const check = () => {
        const found = state.frames.find((f) => f.id === id && !f.method)
        if (found) resolve(found)
        else if (state.disconnected) resolve({ disconnected: state.disconnected })
        else if (Date.now() > end) resolve({ timeout: true })
        else setTimeout(check, 50)
      }
      check()
    })
  },
  terminalText: (sessionId) => state.frames.filter((f) => f.method === 'notification/terminal_output' && f.params.sessionId === sessionId).map((f) => f.params.data).join(''),
  disconnect() {
    port?.disconnect()
    port = null
  }
}
