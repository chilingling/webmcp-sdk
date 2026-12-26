import { spawn, spawnSync, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

export const ROOT = 'C:\\poc'
export const HOST_NAME = 'com.opentiny.robot_wxt'
export const VERSION = process.env.CLI_VERSION || '0.2.0-rc.1'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 换用户启动时子进程可能沿用父进程的环境变量，按当前令牌的用户目录重设 */
export function normalizeUserEnv() {
  const { homedir, username } = os.userInfo()
  const local = path.join(homedir, 'AppData', 'Local')
  Object.assign(process.env, {
    USERPROFILE: homedir,
    USERNAME: username,
    HOMEDRIVE: homedir.slice(0, 2),
    HOMEPATH: homedir.slice(2),
    LOCALAPPDATA: local,
    APPDATA: path.join(homedir, 'AppData', 'Roaming'),
    TEMP: path.join(local, 'Temp'),
    TMP: path.join(local, 'Temp')
  })
  for (const key of Object.keys(process.env)) if (/^npm_/i.test(key)) delete process.env[key]
  fs.mkdirSync(process.env.TEMP, { recursive: true })
  return { homedir, username }
}

/** kind=check：不符合预期即失败；kind=observe：只记录事实 */
export function recorder(label) {
  const rows = []
  const file = path.join(ROOT, 'results', `${label}.json`)
  const add = (kind, name, ok, detail) => {
    rows.push({ kind, name, ok, detail })
    const mark = kind === 'observe' ? 'INFO' : ok ? 'PASS' : 'FAIL'
    console.log(`[${mark}] ${name}${detail === undefined ? '' : ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
    fs.writeFileSync(file, JSON.stringify({ label, rows }, null, 2))
  }
  return {
    check: (name, ok, detail) => add('check', name, Boolean(ok), detail),
    observe: (name, detail) => add('observe', name, null, detail),
    async step(name, fn) {
      try {
        return await fn()
      } catch (err) {
        add('check', `${name}（步骤异常）`, false, String(err?.stack || err).slice(0, 1500))
      }
    }
  }
}

export function encode(message) {
  const body = Buffer.from(JSON.stringify(message))
  const head = Buffer.alloc(4)
  head.writeUInt32LE(body.length)
  return Buffer.concat([head, body])
}

export function decoder(onMessage) {
  let buf = Buffer.alloc(0)
  return (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const end = 4 + buf.readUInt32LE(0)
      const message = JSON.parse(buf.subarray(4, end).toString('utf8'))
      buf = buf.subarray(end)
      onMessage(message)
    }
  }
}

export const HELLO = {
  type: 'hello',
  protocolVersion: '2.0.0',
  extensionVersion: '0.0.0-poc',
  instanceId: 'poc-instance',
  browser: { brands: ['Chromium'] }
}

export async function waitFor(fn, timeoutMs = 15000, interval = 100) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > end) return null
    await sleep(interval)
  }
}

export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

/** 等待全部进程结束，返回耗时；超时返回仍存活的 PID */
export async function waitExit(pids, timeoutMs = 15000) {
  const start = Date.now()
  const gone = await waitFor(() => pids.every((pid) => !alive(pid)), timeoutMs, 20)
  return gone ? { gone: true, ms: Date.now() - start } : { gone: false, left: pids.filter(alive) }
}

export function processes() {
  const out = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      String.raw`[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,@{n='Created';e={if($_.CreationDate){$_.CreationDate.ToFileTimeUtc()}else{0}}} | ConvertTo-Json -Compress`
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }
  )
  return JSON.parse(out).map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name, cmd: p.CommandLine, created: p.Created }))
}

export function descendants(list, root) {
  const out = []
  // Windows 不更新父 PID：父进程退出后 PID 可能被重用，子进程必须晚于父进程创建才算数
  const walk = (parent) => {
    for (const p of list) if (p.ppid === parent.pid && p.pid !== parent.pid && p.created >= parent.created && !out.includes(p)) out.push(p), walk(p)
  }
  const top = list.find((p) => p.pid === root)
  if (top) walk(top)
  return out
}

export function ancestors(list, pid) {
  const chain = []
  let current = list.find((p) => p.pid === pid)
  while (current && chain.length < 8) {
    chain.push(current)
    current = list.find((p) => p.pid === current.ppid)
  }
  return chain
}

export const runDir = () => path.join(process.env.LOCALAPPDATA, 'robot-wxt', 'run')

export function liveHosts() {
  if (!fs.existsSync(runDir())) return []
  return fs
    .readdirSync(runDir())
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(runDir(), f), 'utf8'))
      } catch {
        return null
      }
    })
    .filter((m) => m && alive(m.pid))
}

/** 批处理文件中 % 要写成 %% */
const batch = (s) => s.replace(/%/g, '%%')

export function writeWrapper(file, { node, relativeEntry, chcp = true, args = '--mode wxt native-host %*' }) {
  const lines = ['@echo off', 'setlocal DisableDelayedExpansion']
  if (chcp) lines.push('chcp 65001 >nul')
  lines.push(`"${batch(node)}" "%~dp0${batch(relativeEntry)}" ${args}`, 'exit /b %errorlevel%', '')
  fs.writeFileSync(file, lines.join('\r\n'))
}

export const ENTRY = `${VERSION}\\node_modules\\@opentiny\\webmcp-cli\\dist\\bin.js`

export function npmInstall(nodeDir, hostRoot) {
  const prefix = path.join(hostRoot, VERSION)
  fs.mkdirSync(prefix, { recursive: true })
  const result = spawnSync(
    path.join(nodeDir, 'node.exe'),
    [
      path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      'install', '--prefix', prefix, '--no-audit', '--no-fund', '--omit=dev', '--no-package-lock',
      `@opentiny/webmcp-cli@${VERSION}`
    ],
    { cwd: prefix, encoding: 'utf8', timeout: 300000, windowsHide: true }
  )
  return { status: result.status, entry: fs.existsSync(path.join(hostRoot, ENTRY)), tail: `${result.stdout}${result.stderr}`.slice(-600) }
}

/** 客户端经命名管道握手 */
export function pipeHello(pipe, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const events = []
    const socket = net.connect(pipe)
    const done = (result) => {
      clearTimeout(timer)
      socket.destroy()
      resolve({ result, events })
    }
    const timer = setTimeout(() => done('timeout'), timeoutMs)
    socket.on('connect', () => {
      events.push('connect')
      socket.write(encode({ type: 'hello', protocolVersion: '2.0.0', name: 'poc-client', pid: process.pid }), (err) =>
        events.push(err ? `write:${err.code}` : 'write:ok')
      )
    })
    socket.on('data', decoder((m) => (events.push(`message:${m.type}`), done(m.type))))
    socket.on('error', (err) => (events.push(`error:${err.code}`), done(`error:${err.code}`)))
    socket.on('close', () => done('closed'))
  })
}

export { spawn, spawnSync, execFileSync, fs, os, path, net }
