// 逐项复现方案第 7、8 节里只由源码推断的现象
import { ROOT, recorder, normalizeUserEnv, spawnSync, fs, path } from './lib.mjs'

normalizeUserEnv()
const { observe, step } = recorder('2-observe')
const run = (file, args, options = {}) => {
  const r = spawnSync(file, args, { windowsHide: true, timeout: 60000, ...options })
  return { status: r.status, error: r.error?.code, stdout: r.stdout?.toString('utf8').trim().slice(0, 500), stderr: r.stderr?.toString('utf8').trim().slice(0, 500) }
}

await step('系统信息', () => observe('系统信息', run('powershell.exe', ['-NoProfile', '-Command', "(Get-CimInstance Win32_OperatingSystem).Caption; 'OEMCP ' + (Get-ItemProperty HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage).OEMCP; 'UAC ' + (Get-ItemProperty HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System).EnableLUA"])))
await step('PATH 变量名', () => observe('process.env 中 PATH 的实际键名', Object.keys(process.env).filter((k) => /^path$/i.test(k))))
await step('bash 顺序', () => {
  observe('PATH 中 bash.exe 的顺序', run('where.exe', ['bash']))
  observe('System32 下是否有 bash.exe（WSL）', fs.existsSync('C:\\Windows\\System32\\bash.exe'))
})
await step('install 报错', () => {
  const bin = path.join(ROOT, 'm-ascii', 'host', '0.2.0-rc.1', 'node_modules', '@opentiny', 'webmcp-cli', 'dist', 'bin.js')
  observe('install 当前行为', run(process.execPath, [bin, '--mode', 'wxt', 'install', '--extension-id', 'a'.repeat(32)]))
  observe('doctor 当前行为', run(process.execPath, [bin, '--mode', 'wxt', 'doctor']))
})
await step('npx.ps1', () => {
  const ps = (policy, cmd) => run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', policy, '-Command', cmd])
  observe('Restricted 策略下执行 npx --version', ps('Restricted', 'npx --version'))
  observe('Restricted 策略下执行 npx.cmd --version', ps('Restricted', 'npx.cmd --version'))
})
await step('PowerShell 输出编码', () => {
  const plain = "[Console]::Out.Write([string][char]0x9879 + [char]0x76EE + [char]0x8D44 + [char]0x6599)"
  const fixed = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); ${plain}`
  for (const cp of [437, 936]) {
    for (const [name, script] of [['现有写法', plain], ['指定 UTF-8', fixed]]) {
      const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"chcp ${cp} >nul & powershell.exe -NoProfile -Command "${script}""`], { windowsVerbatimArguments: true, windowsHide: true })
      observe(`PowerShell 输出「项目资料」，代码页 ${cp}，${name}`, { 按UTF8读取: r.stdout.toString('utf8'), 正确: r.stdout.toString('utf8') === '项目资料' })
    }
  }
})
await step('括号删除命令', () => {
  const command = 'echo (Remove-Item -Recurse -Force src)'
  for (const [name, file, args] of [
    ['powershell.exe', 'powershell.exe', ['-NoProfile', '-Command', command]],
    ['Git Bash', 'C:\\Program Files\\Git\\bin\\bash.exe', ['-c', command]]
  ]) {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP, 'poc-rm-'))
    fs.mkdirSync(path.join(dir, 'src'))
    const r = run(file, args, { cwd: dir })
    observe(`${name} 执行 ${command}`, { src仍存在: fs.existsSync(path.join(dir, 'src')), ...r })
  }
})
