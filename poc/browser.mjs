// 真实浏览器 ⇄ 注册表 ⇄ 包装脚本 ⇄ 本机组件 ⇄ CLI
import { ROOT, HOST_NAME, ENTRY, HELLO, recorder, normalizeUserEnv, npmInstall, writeWrapper, processes, descendants, ancestors, waitExit, waitFor, sleep, alive, liveHosts, pipeHello, runDir, spawn, spawnSync, execFileSync, fs, path } from './lib.mjs'

const [label, browserList, hold] = process.argv.slice(2)
const { homedir, username } = normalizeUserEnv()
const { check, observe, step } = recorder(`3-browser-${label}`)
const nodeDir = path.join(ROOT, '节点 Node')
const node = path.join(nodeDir, 'node.exe')
const hostRoot = path.join(homedir, '.robot-wxt', 'host')
const STUCK = 'com.opentiny.poc_stuck'
const KEYS = {
  Chrome: 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts',
  Chromium: 'HKCU\\Software\\Chromium\\NativeMessagingHosts',
  'Chrome for Testing': 'HKCU\\Software\\Google\\Chrome for Testing\\NativeMessagingHosts',
  Edge: 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts'
}

observe('当前用户', { username, homedir, 管理员: spawnSync('net.exe', ['session'], { windowsHide: true }).status === 0 })

const installed = npmInstall(nodeDir, hostRoot)
check('以当前用户安装本机组件', installed.status === 0 && installed.entry, { 目录: hostRoot, ...installed })
const wrapper = path.join(hostRoot, 'native-host.cmd')
writeWrapper(wrapper, { node, relativeEntry: ENTRY })
const stuckWrapper = path.join(hostRoot, 'stuck.cmd')
fs.writeFileSync(path.join(hostRoot, 'stuck.mjs'), "import fs from 'node:fs'\nfs.writeFileSync(new URL('stuck.pid', import.meta.url), String(process.pid))\nfor (;;) {}\n")
writeWrapper(stuckWrapper, { node, relativeEntry: 'stuck.mjs', args: '%*' })

function writeManifest(name, target, extensionId) {
  const file = path.join(hostRoot, `${name}.json`)
  fs.writeFileSync(file, JSON.stringify({ name, description: '本机组件原型', path: target, type: 'stdio', allowed_origins: [`chrome-extension://${extensionId}/`] }, null, 2))
  return file
}
const register = (key, name, file) => execFileSync('reg.exe', ['add', `${key}\\${name}`, '/ve', '/t', 'REG_SZ', '/d', file, '/f'], { windowsHide: true })
const unregister = (key, name) => spawnSync('reg.exe', ['delete', `${key}\\${name}`, '/f'], { windowsHide: true })

const programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
const findExe = (tail) => programFiles.map((dir) => path.join(dir, tail)).find((f) => fs.existsSync(f))
const EXES = {
  chromium: fs.existsSync(path.join(ROOT, 'chromium-path.txt')) && fs.readFileSync(path.join(ROOT, 'chromium-path.txt'), 'utf8').trim(),
  chrome: findExe('Google\\Chrome\\Application\\chrome.exe'),
  msedge: findExe('Microsoft\\Edge\\Application\\msedge.exe')
}

async function launch(exe, tag) {
  const profile = path.join(process.env.TEMP, `poc-${tag}-${Date.now()}`)
  const child = spawn(
    exe,
    ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }
  )
  let stderr = ''
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)))
  let id = 0
  let buf = ''
  const pending = new Map()
  child.stdio[4].setEncoding('utf8')
  child.stdio[4].on('data', (chunk) => {
    buf += chunk
    let end
    while ((end = buf.indexOf('\0')) >= 0) {
      const message = JSON.parse(buf.slice(0, end))
      buf = buf.slice(end + 1)
      const wait = pending.get(message.id)
      if (!wait) continue
      pending.delete(message.id)
      message.error ? wait.reject(new Error(JSON.stringify(message.error))) : wait.resolve(message.result)
    }
  })
  child.stdio[3].on('error', () => {})
  child.stdio[4].on('error', () => {})
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const key = ++id
      const timer = setTimeout(() => (pending.delete(key), reject(new Error(`${method} 超时；浏览器 stderr: ${stderr.slice(-800)}`))), 60000)
      pending.set(key, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) })
      child.stdio[3].write(`${JSON.stringify({ id: key, method, params, sessionId })}\0`)
    })
  const version = await send('Browser.getVersion')
  const { id: extensionId } = await send('Extensions.loadUnpacked', { path: path.join(ROOT, 'src', 'extension') })
  const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${extensionId}/control.html` })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  await waitFor(() => evaluate('typeof poc === "object"'))
  return { child, send, evaluate, extensionId, product: version.product }
}

async function flow(name) {
  const exe = EXES[name]
  if (!exe) return observe(`${name}：未安装`, null)
  for (const key of Object.values(KEYS)) unregister(key, HOST_NAME)
  let browser = await launch(exe, name)
  observe(`${name}：版本`, browser.product)
  const manifest = writeManifest(HOST_NAME, wrapper, browser.extensionId)
  const connect = (host = HOST_NAME, wait = 15000) => browser.evaluate(`poc.connect(${JSON.stringify(host)}, ${JSON.stringify(HELLO)}, ${wait})`)
  const call = (method, params, wait) => browser.evaluate(`poc.call(${JSON.stringify(method)}, ${JSON.stringify(params)}, ${wait ?? 30000})`)
  const disconnect = () => browser.evaluate('poc.disconnect()')
  const currentHost = () => liveHosts().at(-1)

  await step(`${name}：注册表键`, async () => {
    const result = { 未登记: (await connect()).error }
    for (const [keyName, key] of Object.entries(KEYS)) {
      register(key, HOST_NAME, manifest)
      const r = await connect()
      result[keyName] = r.ok ? `连通，${r.ms} ms` : r.error
      await disconnect()
      unregister(key, HOST_NAME)
      await sleep(300)
    }
    observe(`${name}：只登记单个注册表键（浏览器运行期间写入）`, result)
  })

  for (const keyName of ['Chrome', 'Chromium', 'Edge']) register(KEYS[keyName], HOST_NAME, manifest)

  await step(`${name}：连接`, async () => {
    const r = await connect()
    check(`${name}：按方案登记三个键后连通`, r.ok, r)
    const host = currentHost()
    const list = processes()
    observe(`${name}：进程链`, ancestors(list, host.pid).map((p) => `${p.name}(${p.pid}) ${(p.cmd ?? '').slice(0, 260)}`))
    const cli = spawnSync(node, [path.join(hostRoot, ENTRY), '--mode', 'wxt', 'skills', 'list', '--json'], { encoding: 'utf8', timeout: 60000, windowsHide: true })
    check(`${name}：CLI 经命名管道往返到扩展`, cli.status === 0, { status: cli.status, out: `${cli.stdout}${cli.stderr}`.trim().slice(0, 300) })
  })

  await step(`${name}：命令执行`, async () => {
    const workspace = path.join(homedir, '项目资料')
    fs.mkdirSync(workspace, { recursive: true })
    const r = await call('system/bash', { command: 'echo "中文输出"; pwd; uname -s; echo "$BASH"; command -v git node', workspacePath: workspace })
    check(`${name}：system/bash 在中文工作目录执行`, r.result?.exitCode === 0 && r.result.stdout.includes('中文输出') && r.result.stdout.includes('项目资料'), r.result ?? r)
    const t = Date.now()
    const slow = await call('system/bash', { command: 'sleep 60', workspacePath: workspace, timeoutMs: 3000 })
    check(`${name}：system/bash 3 秒超时按时返回`, slow.error?.code === -32001 && Date.now() - t < 10000, { ms: Date.now() - t, ...slow })
  })

  await step(`${name}：终端`, async () => {
    const pid = currentHost().pid
    const open = await call('terminal/open', { workspacePath: path.join(homedir, '项目资料'), cols: 100, rows: 30 })
    const id = open.result?.sessionId
    const text = () => browser.evaluate(`poc.terminalText(${JSON.stringify(id)})`)
    await waitFor(async () => (await text()).length > 0, 10000)
    await sleep(1500)
    await call('terminal/input', { sessionId: id, data: 'echo "终端-$((40+2))"\r' })
    const seen = await waitFor(async () => (await text()).includes('终端-42'), 15000)
    check(`${name}：终端可输入并显示中文`, seen, seen ? undefined : { open, text: (await text()).slice(-500) })
    const close = await call('terminal/close', { sessionId: id })
    await sleep(2500)
    check(`${name}：终端就绪后关闭，本机组件仍在运行`, alive(pid), { close, disconnected: await browser.evaluate('poc.state.disconnected') })

    if (!alive(pid)) await connect()
    const pid2 = currentHost().pid
    const quick = await call('terminal/open', { cols: 80, rows: 24 })
    const quickClose = await call('terminal/close', { sessionId: quick.result?.sessionId })
    await sleep(2500)
    check(`${name}：终端打开后立即关闭，本机组件仍在运行`, alive(pid2), { quickClose, disconnected: await browser.evaluate('poc.state.disconnected') })
    if (!alive(pid2)) await connect()
  })

  /** 本机组件带着终端与长命令时断开，核对整棵进程树 */
  const busyTree = async () => {
    const host = currentHost()
    const open = await call('terminal/open', { cols: 80, rows: 24 })
    await sleep(2500)
    await call('terminal/input', { sessionId: open.result.sessionId, data: 'sleep 611\r' })
    await browser.evaluate(`void poc.call('system/bash', { command: 'sleep 622', timeoutMs: 300000 }, 1000)`)
    await sleep(2500)
    const list = processes()
    const cmd = list.find((p) => p.pid === host.pid)
    const tree = [cmd, ...descendants(list, host.pid)]
    const parent = list.find((p) => p.pid === cmd.ppid)
    if (parent?.name.toLowerCase() === 'cmd.exe') tree.push(parent)
    return tree
  }
  const reportExit = async (title, tree) => {
    const exit = await waitExit(tree.map((p) => p.pid), 15000)
    check(title, exit.gone, { 进程: tree.map((p) => p.name), ms: exit.ms, 残留: exit.left?.map((pid) => tree.find((p) => p.pid === pid)).map((p) => `${p.name} ${(p.cmd ?? '').slice(0, 120)}`) })
    for (const pid of exit.left ?? []) spawnSync('taskkill', ['/pid', String(pid), '/F'], { windowsHide: true })
  }

  await step(`${name}：空闲断开`, async () => {
    const host = currentHost()
    const parent = processes().find((p) => p.pid === host.pid)?.ppid
    await disconnect()
    const exit = await waitExit([host.pid, parent])
    check(`${name}：扩展断开后 Node 与 cmd.exe 退出（空闲）`, exit.gone, exit)
    check(`${name}：退出后运行目录已清理`, fs.readdirSync(runDir()).length === 0, fs.readdirSync(runDir()))
  })
  await step(`${name}：忙时断开`, async () => {
    await connect()
    const tree = await busyTree()
    await disconnect()
    await reportExit(`${name}：扩展断开后整棵进程树退出（有终端和长命令）`, tree)
  })
  await step(`${name}：Node 卡死`, async () => {
    const file = writeManifest(STUCK, stuckWrapper, browser.extensionId)
    for (const keyName of ['Chrome', 'Chromium', 'Edge']) register(KEYS[keyName], STUCK, file)
    const pidFile = path.join(hostRoot, 'stuck.pid')
    fs.rmSync(pidFile, { force: true })
    await connect(STUCK, 3000)
    const pid = Number(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8')))
    const parent = processes().find((p) => p.pid === pid)?.ppid
    await disconnect()
    await sleep(8000)
    observe(`${name}：Node 卡死时断开，8 秒后`, { 'cmd.exe 仍在': alive(parent), 'Node 仍在': alive(pid) })
    spawnSync('taskkill', ['/pid', String(pid), '/F'], { windowsHide: true })
    for (const keyName of ['Chrome', 'Chromium', 'Edge']) unregister(KEYS[keyName], STUCK)
  })
  await step(`${name}：浏览器正常退出`, async () => {
    await connect()
    const tree = await busyTree()
    browser.send('Browser.close').catch(() => {})
    await reportExit(`${name}：浏览器正常退出后整棵进程树退出`, tree)
    await waitExit([browser.child.pid])
  })
  await step(`${name}：浏览器被强制结束`, async () => {
    browser = await launch(exe, name)
    writeManifest(HOST_NAME, wrapper, browser.extensionId)
    const r = await connect()
    check(`${name}：重启浏览器后再次连通`, r.ok, r)
    const tree = await busyTree()
    process.kill(browser.child.pid, 'SIGKILL')
    await reportExit(`${name}：浏览器主进程被强制结束后整棵进程树退出`, tree)
  })
  spawnSync('taskkill', ['/pid', String(browser.child.pid), '/T', '/F'], { windowsHide: true })
}

for (const name of browserList.split(',').filter((n) => n !== 'none')) await step(`${name}：整体流程`, () => flow(name))

// 保持连接，等编排脚本用其他账号访问命名管道
if (hold) {
  await step('等待其他账号访问命名管道', async () => {
    const browser = await launch(EXES[hold], 'hold')
    const file = writeManifest(HOST_NAME, wrapper, browser.extensionId)
    for (const keyName of ['Chrome', 'Chromium', 'Edge']) register(KEYS[keyName], HOST_NAME, file)
    const r = await browser.evaluate(`poc.connect(${JSON.stringify(HOST_NAME)}, ${JSON.stringify(HELLO)})`)
    check('保持连接的本机组件已就绪', r.ok, r)
    const host = liveHosts().at(-1)
    check('正向对照：同一用户能完成握手', (await pipeHello(host.socketPath)).result === 'hello_ok')
    const share = path.join(ROOT, 'share')
    fs.writeFileSync(path.join(share, 'pipe.tmp'), JSON.stringify({ pipe: host.socketPath, runDir: runDir(), hostRoot, owner: username }))
    fs.renameSync(path.join(share, 'pipe.tmp'), path.join(share, 'pipe.json'))
    const done = await waitFor(() => fs.existsSync(path.join(share, 'probe-done')), 180000, 500)
    observe('其他账号的探测已结束', Boolean(done))
    check('探测之后本机组件仍在运行', alive(host.pid))
    check('探测之后同一用户仍能握手', (await pipeHello(host.socketPath)).result === 'hello_ok')
    const clients = await browser.evaluate(`poc.state.frames.filter((f) => f.type === 'clients').map((f) => f.clients.map((c) => c.name))`)
    observe('扩展收到的客户端列表变化', clients)
    spawnSync('taskkill', ['/pid', String(browser.child.pid), '/T', '/F'], { windowsHide: true })
  })
}
process.exit(0)
