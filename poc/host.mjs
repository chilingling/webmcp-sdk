// 直接与本机组件通信，检查需要精确控制时序或环境变量的两种情况
import { ROOT, HELLO, ENTRY, recorder, normalizeUserEnv, encode, decoder, waitFor, sleep, spawn, fs, path } from './lib.mjs'

normalizeUserEnv()
const { observe, step } = recorder('5-host')
const base = path.join(ROOT, 'm-ascii', 'host')
const entry = path.join(base, ENTRY)

async function start(file, env = process.env) {
  const child = spawn(process.execPath, [file, '--mode', 'wxt', 'native-host'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const frames = []
  let stderr = ''
  child.stdout.on('data', decoder((m) => frames.push(m)))
  child.stderr.on('data', (d) => (stderr += d))
  child.stdin.on('error', () => {})
  const send = (m) => child.stdin.write(encode(m))
  send(HELLO)
  await waitFor(() => frames.some((f) => f.type === 'hello_ok') || child.exitCode !== null)
  return { child, frames, send, stderr: () => stderr }
}

async function openThenClose(file) {
  const host = await start(file)
  // close 不带 sessionId 时关闭全部会话，不必等 open 的响应，确保终端尚未就绪
  host.send({ jsonrpc: '2.0', id: 'open', method: 'terminal/open', params: { cols: 80, rows: 24 } })
  host.send({ jsonrpc: '2.0', id: 'close', method: 'terminal/close', params: {} })
  await sleep(6000)
  const result = { 本机组件仍在运行: host.child.exitCode === null, 退出码: host.child.exitCode, 响应: host.frames.filter((f) => f.id), stderr: host.stderr().slice(-700) }
  host.child.stdin.end()
  return result
}

await step('终端未就绪时关闭', async () => {
  for (let i = 1; i <= 3; i++) observe(`现有代码：终端未就绪时关闭，第 ${i} 次`, await openThenClose(entry))
  const patched = path.join(path.dirname(entry), 'bin-patched.js')
  const source = fs.readFileSync(entry, 'utf8')
  const next = source.replace(/term\.kill\("SIGHUP"\)/g, 'term.kill()')
  observe('补丁已生效', next !== source)
  fs.writeFileSync(patched, next)
  for (let i = 1; i <= 3; i++) observe(`改为 term.kill()：终端未就绪时关闭，第 ${i} 次`, await openThenClose(patched))
})

await step('只有 Git\\cmd 在 PATH 中', async () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k)))
  // Git for Windows 默认只把 Git\cmd 加入 PATH
  env.Path = ['C:\\Windows\\System32', 'C:\\Windows', 'C:\\Program Files\\Git\\cmd'].join(';')
  const host = await start(entry, env)
  const workspacePath = path.join(ROOT, 'm-用户 项目资料')
  host.send({ jsonrpc: '2.0', id: 'bash', method: 'system/bash', params: { command: 'uname -a; echo "$BASH"; pwd; command -v git', workspacePath } })
  await waitFor(() => host.frames.some((f) => f.id === 'bash'), 40000)
  observe('Git 默认安装的 PATH 下执行 system/bash', { 'Git Bash 已安装': fs.existsSync('C:\\Program Files\\Git\\bin\\bash.exe'), 'System32\\bash.exe': fs.existsSync('C:\\Windows\\System32\\bash.exe'), 响应: host.frames.find((f) => f.id === 'bash') ?? '40 秒无响应' })
  host.child.stdin.end()
})
await sleep(500)
process.exit(0)
