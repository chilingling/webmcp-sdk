// 不经浏览器，按 Chromium 的方式用 cmd.exe 启动包装脚本，覆盖路径 × 代码页 × 是否 chcp
import { ROOT, HELLO, ENTRY, recorder, normalizeUserEnv, npmInstall, writeWrapper, encode, decoder, waitExit, alive, liveHosts, processes, ancestors, spawn, fs, path } from './lib.mjs'

normalizeUserEnv()
const { check, observe, step } = recorder('1-matrix')
const plainNode = process.execPath
const cnNode = path.join(ROOT, '节点 Node', 'node.exe')
const oddNodeDir = path.join(ROOT, "节点 & (100%)! ^'x")
fs.cpSync(path.dirname(cnNode), oddNodeDir, { recursive: true })
const oddNode = path.join(oddNodeDir, 'node.exe')

const dirs = {
  英文目录: path.join(ROOT, 'm-ascii', 'host'),
  中文目录: path.join(ROOT, 'm-用户 项目资料', 'host'),
  '中文加特殊字符目录': path.join(ROOT, "m-张三 & (100%)! ^'x", 'host')
}
const first = Object.values(dirs)[0]
const installed = npmInstall(path.dirname(cnNode), first)
check('npm 安装本机组件（Node 位于中文目录）', installed.status === 0 && installed.entry, installed)
for (const dir of Object.values(dirs).slice(1)) fs.cpSync(first, dir, { recursive: true })

let sequence = 0
async function trial(wrapper, codepage) {
  // 每次用不同的 origin，并发时据此找到各自的本机组件
  const origin = `chrome-extension://poc${++sequence}/`
  const started = Date.now()
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"chcp ${codepage} >nul & "${wrapper}" ${origin} --parent-window=0"`], {
    windowsVerbatimArguments: true,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += d))
  let ready
  const hello = new Promise((resolve) => {
    ready = resolve
    child.stdout.on('data', (chunk) => {
      try {
        push(chunk)
      } catch (err) {
        resolve({ type: 'bad-stdout', text: chunk.toString().slice(0, 200) })
      }
    })
    child.on('exit', (code) => resolve({ type: 'exited', code }))
    setTimeout(() => resolve({ type: 'timeout' }), 20000)
  })
  const push = decoder((m) => m.type === 'hello_ok' && ready(m))
  child.stdin.on('error', () => {})
  child.stdin.write(encode(HELLO))
  const reply = await hello
  const startMs = Date.now() - started
  const host = liveHosts().find((m) => m.origin === origin)
  let exit = null
  if (host) {
    child.stdin.end()
    exit = await waitExit([host.pid, child.pid])
  }
  if (alive(child.pid)) child.kill()
  return { ok: reply.type === 'hello_ok' && exit?.gone === true, reply: reply.type, startMs, exit, stderr: stderr.slice(0, 300) || undefined }
}

const trials = []
let wrapperSequence = 0
for (const [dirName, dir] of Object.entries(dirs)) {
  for (const [nodeName, node] of [['英文 Node 路径', plainNode], ['中文 Node 路径', cnNode], ['中文加特殊字符 Node 路径', oddNode]]) {
    for (const chcp of [true, false]) {
      const wrapper = path.join(dir, `native-host-${++wrapperSequence}.cmd`)
      writeWrapper(wrapper, { node, relativeEntry: ENTRY, chcp })
      for (const codepage of [936, 437]) {
        trials.push({ wrapper, codepage, chcp, name: `${dirName} / ${nodeName} / 代码页 ${codepage} / ${chcp ? '有' : '无'} chcp 65001` })
      }
    }
  }
}
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let t = trials.shift(); t; t = trials.shift()) {
      await step(t.name, async () => {
        const r = await trial(t.wrapper, t.codepage)
        if (t.chcp) check(t.name, r.ok, r)
        else observe(t.name, { 结果: r.ok ? '成功' : '失败', ...r })
      })
    }
  })
)
process.exit(0)
