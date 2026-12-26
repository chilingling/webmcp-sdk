// 正式 install 命令 ⇄ 注册表 ⇄ 包装脚本 ⇄ 本机组件 ⇄ CLI，浏览器以无界面模式运行
import { ROOT, HELLO, recorder, normalizeUserEnv, processes, descendants, waitExit, waitFor, sleep, alive, liveHosts, runDir, spawn, spawnSync, fs, path } from './lib.mjs'

const [label, name] = process.argv.slice(2)
const { homedir, username } = normalizeUserEnv()
const { check, observe, step } = recorder(label)
let failed = 0
const ok = (title, pass, detail) => { if (!pass) failed++; check(title, pass, detail) }
const run = async (title, fn) => { try { await fn() } catch (err) { ok(`${title}（步骤异常）`, false, String(err?.stack || err).slice(0, 1500)) } }
const nodeDir = path.join(ROOT, '节点 Node')
const hostRoot = path.join(homedir, '.robot-wxt', 'host')
const V1 = '0.2.0-verify.1'
const V2 = '0.2.0-verify.2'
const tgz = (v) => path.join(ROOT, 'tgz', `opentiny-webmcp-cli-${v}.tgz`)
const KEYS = ['Google\\Chrome', 'Chromium', 'Microsoft\\Edge'].map((k) => `HKCU\\Software\\${k}\\NativeMessagingHosts\\com.opentiny.robot_wxt`)

// Git for Windows 默认只把 Git\cmd 加入 PATH；变量名写作 Path
const userEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k)))
userEnv.Path = [nodeDir, 'C:\\Windows\\System32', 'C:\\Windows', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0', 'C:\\Program Files\\Git\\cmd'].join(';')

/** 与用户相同：在 PowerShell（执行策略 Restricted）中运行 npx.cmd */
function install(version, extensionId, extra = '') {
  const started = Date.now()
  // 该版本已安装过时直接用已安装的 CLI，省去 npx 重复下载
  if (fs.existsSync(path.join(hostRoot, version))) {
    const r = cli(version, 'install', '--extension-id', extensionId)
    return { ...r, ms: Date.now() - started }
  }
  const command = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); npx.cmd -y -p '${tgz(version)}' webmcp-cli --mode wxt install --extension-id ${extensionId} --package '${tgz(version)}' ${extra}; exit $LASTEXITCODE`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Restricted', '-Command', command], { env: userEnv, cwd: homedir, encoding: 'utf8', timeout: 600000, windowsHide: true })
  return { status: r.status, out: `${r.stdout}${r.stderr}`.trim().slice(-1800), ms: Date.now() - started }
}
const cli = (version, ...args) => {
  const r = spawnSync(path.join(nodeDir, 'node.exe'), [path.join(hostRoot, version, 'node_modules', '@opentiny', 'webmcp-cli', 'dist', 'bin.js'), '--mode', 'wxt', ...args], { env: userEnv, encoding: 'utf8', timeout: 60000, windowsHide: true })
  return { status: r.status, out: `${r.stdout}${r.stderr}`.trim() }
}

const programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
const findExe = (tail) => programFiles.map((dir) => path.join(dir, tail)).find((f) => fs.existsSync(f))
const EXES = {
  chromium: fs.existsSync(path.join(ROOT, 'chromium-path.txt')) && fs.readFileSync(path.join(ROOT, 'chromium-path.txt'), 'utf8').trim(),
  chrome: findExe('Google\\Chrome\\Application\\chrome.exe'),
  msedge: findExe('Microsoft\\Edge\\Application\\msedge.exe')
}

async function launch(exe) {
  const profile = path.join(process.env.TEMP, `poc-${Date.now()}`)
  const child = spawn(exe, ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  let id = 0
  let buf = ''
  const pending = new Map()
  child.stdio[4].setEncoding('utf8')
  child.stdio[4].on('data', (chunk) => {
    buf += chunk
    let end
    while ((end = buf.indexOf('\0')) >= 0) {
      const m = JSON.parse(buf.slice(0, end))
      buf = buf.slice(end + 1)
      const wait = pending.get(m.id)
      if (!wait) continue
      pending.delete(m.id)
      m.error ? wait.reject(new Error(JSON.stringify(m.error))) : wait.resolve(m.result)
    }
  })
  child.stdio[3].on('error', () => {})
  child.stdio[4].on('error', () => {})
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const key = ++id
    const timer = setTimeout(() => (pending.delete(key), reject(new Error(`${method} 超时`))), 60000)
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

const browser = await launch(EXES[name])
observe('环境', { username, 浏览器: browser.product, PATH: userEnv.Path })
const connect = () => browser.evaluate(`poc.connect('com.opentiny.robot_wxt', ${JSON.stringify(HELLO)})`)
const call = (method, params, wait = 30000) => browser.evaluate(`poc.call(${JSON.stringify(method)}, ${JSON.stringify(params)}, ${wait})`)
const disconnected = () => browser.evaluate('poc.state.disconnected')
const workspace = path.join(homedir, '项目资料 & (1)')
fs.mkdirSync(workspace, { recursive: true })
const EXT_OTHER = 'b'.repeat(32)

await run('安装', async () => {
  observe('安装前连接', (await connect()).error)
  const r = install(V1, browser.extensionId)
  ok('浏览器运行期间执行安装命令', r.status === 0 && KEYS.every((k) => r.out.includes(k)), r)
  const c = await connect()
  ok('不重启浏览器即可连通，版本正确', c.ok && c.hello?.hostVersion === V1, c)
  const env = JSON.parse(fs.readFileSync(path.join(hostRoot, 'env.json'), 'utf8')).env
  ok('环境快照保存了 PATH', env.PATH?.includes('Git\\cmd') && !env.PATH.includes('_npx'), env)
  const d = cli(V1, 'doctor')
  ok('doctor 报告三个浏览器的登记与运行中的本机组件', d.status === 0 && (d.out.match(/com\.opentiny\.robot_wxt\.json/g) ?? []).length === 3 && d.out.includes(`host ${V1}`), d)
  const s = cli(V1, 'skills', 'list', '--json')
  ok('CLI 经命名管道往返到扩展', s.status === 0, s)
})

await run('命令', async () => {
  const r = await call('system/bash', { command: 'echo "中文输出"; pwd; uname -s; command -v git', workspacePath: workspace })
  ok('PATH 只有 Git\\cmd 时用 Git Bash 执行', r.result?.exitCode === 0 && /中文输出[\s\S]*项目资料[\s\S]*(MINGW|MSYS)/.test(r.result.stdout), r.result ?? r)
  const shells = await browser.evaluate(`poc.state.frames.find((f) => f.type === 'hello_ok')?.capabilities.shells`)
  ok('握手时列出 bash、pwsh、powershell', JSON.stringify(shells) === JSON.stringify(['bash', 'pwsh', 'powershell']), shells)
  for (const shell of ['pwsh', 'powershell']) {
    const p = await call('system/bash', { shell, command: `$v = '中文输出'; Write-Output $v; (Get-Location).Path; node -e "console.log('外部程序：中文'); process.exit(42)"`, workspacePath: workspace })
    ok(`${shell} 按 PowerShell 语法执行，中文与退出码正确`, p.result?.exitCode === 42 && p.result.stderr === '' && /中文输出[\s\S]*项目资料[\s\S]*外部程序：中文/.test(p.result.stdout), p.result ?? p)
    const t = Date.now()
    const slow = await call('system/bash', { shell, command: 'Start-Sleep 60', workspacePath: workspace, timeoutMs: 3000 })
    ok(`${shell} 超时按时返回`, slow.error?.code === -32001 && Date.now() - t < 9000, { ms: Date.now() - t, ...slow })
  }
  const bad = await call('system/bash', { shell: 'cmd', command: 'echo x', workspacePath: workspace })
  ok('不支持的 shell 报参数错误并列出可用项', bad.error?.code === -32602 && bad.error.message.includes('bash、pwsh、powershell'), bad)
  for (const [command, detached] of [['sleep 60', false], ['sleep 60 & wait', true]]) {
    const t = Date.now()
    const slow = await call('system/bash', { command, workspacePath: workspace, timeoutMs: 2000 })
    ok(`超时按时返回，并如实说明是否可能仍在运行：${command}`, slow.error?.code === -32001 && Date.now() - t < 8000 && slow.error.message.includes('仍在运行') === detached, { ms: Date.now() - t, ...slow })
  }
})

await run('终端', async () => {
  const pid = liveHosts().at(-1).pid
  for (let i = 0; i < 3; i++) {
    await browser.evaluate(`void poc.call('terminal/open', { cols: 80, rows: 24 }); void poc.call('terminal/close', {})`)
  }
  await sleep(5000)
  ok('终端未就绪时关闭，本机组件仍在运行', alive(pid) && !(await disconnected()), await disconnected())
  const quick = descendants(processes(), pid)
  ok('终端未就绪时关闭，除 conhost 外没有残留子进程', quick.every((p) => p.name === 'conhost.exe'), quick.map((p) => p.name))
  const open = await call('terminal/open', { workspacePath: workspace, cols: 100, rows: 30 })
  const id = open.result?.sessionId
  await sleep(2500)
  await call('terminal/input', { sessionId: id, data: 'echo "终端-$((40+2))"\r' })
  const seen = await waitFor(async () => (await browser.evaluate(`poc.terminalText(${JSON.stringify(id)})`)).includes('终端-42'))
  ok('终端可输入并显示中文', seen, open)
  const busy = install(V2, browser.extensionId)
  ok('终端打开时升级：提示下次连接生效，终端不中断', busy.status === 0 && busy.out.includes('下次连接时生效') && !(await disconnected()), busy)
  await call('terminal/close', { sessionId: id })
  await sleep(3000)
  const after = descendants(processes(), pid)
  ok('终端就绪后关闭，除 conhost 外没有残留子进程', after.every((p) => p.name === 'conhost.exe'), after.map((p) => p.name))
})

await run('升级', async () => {
  const host = liveHosts().at(-1)
  const cmdPid = processes().find((p) => p.pid === host.pid)?.ppid
  const r = install(V2, EXT_OTHER)
  ok('空闲时重新执行安装：通知旧版本切换', r.status === 0 && r.out.includes('已通知'), r)
  const exit = await waitExit([host.pid, cmdPid])
  ok('旧的 Node 与 cmd.exe 退出', exit.gone, exit)
  const c = await connect()
  ok('重连后是新版本', c.ok && c.hello?.hostVersion === V2, c)
  const manifest = JSON.parse(fs.readFileSync(path.join(hostRoot, 'com.opentiny.robot_wxt.json'), 'utf8'))
  ok('清单保留两个扩展 ID', manifest.allowed_origins.length === 2, manifest)
  const again = install(V2, browser.extensionId)
  ok('重复安装：不重启、不断开', again.status === 0 && !again.out.includes('已通知') && !(await disconnected()), again)
  const down = install(V1, browser.extensionId)
  ok('安装旧版本不降级', down.status === 0 && down.out.includes(`已安装更高版本 ${V2}`) && !(await disconnected()), down)
})

await run('退出', async () => {
  const host = liveHosts().at(-1)
  const open = await call('terminal/open', { cols: 80, rows: 24 })
  await sleep(2500)
  await call('terminal/input', { sessionId: open.result.sessionId, data: 'sleep 611\r' })
  await browser.evaluate(`void poc.call('system/bash', { command: 'sleep 622', timeoutMs: 300000 }, 1000)`)
  await sleep(2500)
  const list = processes()
  const self = list.find((p) => p.pid === host.pid)
  const tree = [self, list.find((p) => p.pid === self.ppid), ...descendants(list, host.pid)]
  await browser.evaluate('poc.disconnect()')
  const exit = await waitExit(tree.map((p) => p.pid))
  ok('有终端和长命令时断开，整棵进程树退出', exit.gone, { 进程: tree.map((p) => `${p.name} ${p.pid}<-${p.ppid}`), ...exit, 残留: tree.filter((p) => exit.left?.includes(p.pid)).map((p) => p.cmd) })
  ok('运行目录已清理', fs.readdirSync(runDir()).length === 0, fs.readdirSync(runDir()))
})
spawnSync('taskkill', ['/pid', String(browser.child.pid), '/T', '/F'], { windowsHide: true })
console.log(`未通过 ${failed} 项`)
process.exit(failed ? 1 : 0)
