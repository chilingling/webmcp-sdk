// 模拟 host：打开终端 / 启动命令 → 关闭 → 立即退出。父进程记录退出前的进程树，再观察残留的名称与时长
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { processes, descendants, sleep, spawn, spawnSync } from './lib.mjs'
const bash = 'C:\\Program Files\\Git\\bin\\bash.exe'
const kill = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' })
if (process.argv[2] === 'host') {
  const [, , , mode, order, linger] = process.argv
  const pty = createRequire(import.meta.url)('node-pty')
  let term, child
  if (mode !== 'cmd') {
    term = pty.spawn(bash, [], { cols: 80, rows: 24, cwd: process.cwd(), env: process.env })
    term.onData(() => {})
    if (mode !== 'unready') { await sleep(2500); term.write('sleep 611\r') }
  }
  if (mode === 'cmd' || mode === 'both') child = spawn(bash, ['-c', 'sleep 622'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  if (mode !== 'unready') await sleep(2500)
  process.stdout.write('ready\n')
  if (mode !== 'unready') await new Promise((r) => process.stdin.once('data', r))
  if (term) order === 'killFirst' ? (term.kill(), kill(term.pid)) : (kill(term.pid), term.kill())
  if (child) kill(child.pid)
  await sleep(Number(linger))
  process.exit(0)
}
const self = fileURLToPath(import.meta.url)
async function scenario(mode, order, linger) {
  const host = spawn(process.execPath, [self, 'host', mode, order, String(linger)], { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = new Promise((r) => host.once('exit', r))
  let tree = []
  await new Promise((r) => host.stdout.once('data', r))
  if (mode !== 'unready') { tree = descendants(processes(), host.pid); host.stdin.write('go') }
  else tree = descendants(processes(), host.pid)
  await exited
  const seen = []
  for (const wait of [2000, 8000]) {
    await sleep(wait)
    const now = processes()
    seen.push(tree.filter((t) => now.some((p) => p.pid === t.pid && p.created === t.created)).map((p) => `${p.name} ${p.pid}<-${p.ppid} ${(p.cmd ?? '').slice(0, 110)}`))
  }
  return `[RESULT] ${mode} ${order} 停留${linger}ms :: ${JSON.stringify({ tree: tree.map((p) => `${p.name} ${p.pid}<-${p.ppid}`), after2s: seen[0], after10s: seen[1] })}`
}
const all = []
for (const args of [['term', 'killFirst', 0], ['term', 'killFirst', 3000], ['term', 'taskkillFirst', 0], ['cmd', '-', 0], ['both', 'killFirst', 0], ['unready', 'killFirst', 3000]]) all.push(scenario(...args))
for (const r of await Promise.all(all)) console.log(r)
process.exit(0)
