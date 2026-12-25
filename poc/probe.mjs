// 以指定账号访问另一个用户的命名管道与文件
import { ROOT, recorder, normalizeUserEnv, pipeHello, encode, spawnSync, fs, path, sleep } from './lib.mjs'

const [label, expectation] = process.argv.slice(2)
const { username } = normalizeUserEnv()
const { check, observe, step } = recorder(`4-pipe-${label}`)
const { pipe, runDir, hostRoot, owner } = JSON.parse(fs.readFileSync(path.join(ROOT, 'share', 'pipe.json'), 'utf8'))
observe('探测账号与管道所有者', { 探测账号: username, 所有者: owner })
const attempt = (fn) => {
  try {
    return fn()
  } catch (err) {
    return `${err.code}`
  }
}
await step('枚举', () => observe('能枚举到管道名', attempt(() => fs.readdirSync('\\\\.\\pipe\\').some((n) => pipe.endsWith(n)))))
await step('握手', async () => {
  const r = await pipeHello(pipe)
  if (expectation === 'denied') check('不能完成握手', r.result !== 'hello_ok', r)
  else observe('握手结果', r)
})
await step('分别以读、写方式打开', async () => {
  const result = {}
  for (const flag of ['r+', 'r', 'w']) {
    result[flag] = attempt(() => {
      const fd = fs.openSync(pipe, flag === 'w' ? fs.constants.O_WRONLY : flag)
      let write = '未尝试'
      if (flag !== 'r') write = attempt(() => `写入 ${fs.writeSync(fd, encode({ type: 'hello', protocolVersion: '2.0.0', name: 'probe' }))} 字节`)
      fs.closeSync(fd)
      return `已打开，${write}`
    })
    await sleep(200)
  }
  if (expectation === 'denied') check('不能以可写方式打开', !/^已打开/.test(result['r+']) && !/^已打开/.test(result.w), result)
  else observe('打开结果', result)
})
await step('权限', () => {
  const name = pipe.replace('\\\\.\\pipe\\', '')
  const script = `$c=[IO.Pipes.NamedPipeClientStream]::new('.', '${name}', [IO.Pipes.PipeAccessRights]::ReadData -bor [IO.Pipes.PipeAccessRights]::ReadPermissions, [IO.Pipes.PipeOptions]::None, [Security.Principal.TokenImpersonationLevel]::Anonymous, [IO.HandleInheritability]::None); $c.Connect(3000); $c.GetAccessControl().GetSecurityDescriptorSddlForm('All'); $c.GetAccessControl().Access | ForEach-Object { "$($_.IdentityReference) $($_.AccessControlType) $($_.PipeAccessRights)" }; $c.Dispose()`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); ${script}`], { encoding: 'utf8', timeout: 30000, windowsHide: true })
  observe('管道的访问控制列表', `${r.stdout}${r.stderr}`.trim().slice(0, 1200))
})
await step('文件', () => {
  const read = attempt(() => fs.readdirSync(runDir).length >= 0 && '可读')
  const write = attempt(() => (fs.writeFileSync(path.join(hostRoot, 'native-host.cmd'), '', { flag: 'a' }), '可写'))
  if (expectation === 'denied') check('不能读取运行目录、不能改写启动脚本', read !== '可读' && write !== '可写', { read, write })
  else observe('文件访问', { read, write })
})
process.exit(0)
