$ErrorActionPreference = 'Stop'
$root = 'C:\poc'
New-Item -ItemType Directory -Force "$root\src", "$root\results", "$root\share", "$root\browsers" | Out-Null
Copy-Item -Recurse -Force "$PSScriptRoot\*" "$root\src"

# 含中文的 Node 目录，两个测试账号都从这里启动
$nodeDir = Split-Path (Get-Command node.exe).Source
Copy-Item -Recurse -Force $nodeDir "$root\节点 Node"

# 浏览器放在所有用户可读的位置；只有用到 Playwright Chromium 的任务才下载
if ($env:TASK -in 'browser-chromium', 'user-flow', 'user-pipe') {
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
Push-Location "$root\src"
npm init -y | Out-Null
npm install --no-audit --no-fund playwright-core
npx.cmd playwright-core install chromium --no-shell
node -e "process.stdout.write(require('playwright-core').chromium.executablePath())" | Set-Content -NoNewline "$root\chromium-path.txt"
Pop-Location
}

if ($env:TASK -notlike 'user-*') { exit 0 }

function New-TestUser([string]$name) {
  $plain = 'Aa1!' + [guid]::NewGuid().ToString('N')
  Write-Host "::add-mask::$plain"
  $secure = ConvertTo-SecureString $plain -AsPlainText -Force
  New-LocalUser -Name $name -Password $secure -PasswordNeverExpires | Out-Null
  Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name -ErrorAction SilentlyContinue
  $cred = [pscredential]::new("$env:COMPUTERNAME\$name", $secure)
  $cred | Export-Clixml "$env:RUNNER_TEMP\$name.xml"
}
New-TestUser '张三'
New-TestUser 'otheruser'

# 只有 share 与 results 可由测试账号写入
icacls "$root\share" /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
icacls "$root\results" /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
Get-LocalGroupMember -SID 'S-1-5-32-544' | Format-Table Name, ObjectClass
