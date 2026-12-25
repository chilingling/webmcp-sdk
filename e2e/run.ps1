$ErrorActionPreference = 'Stop'
$root = 'C:\poc'
New-Item -ItemType Directory -Force "$root\src", "$root\results", "$root\browsers", "$root\tgz" | Out-Null
Copy-Item -Recurse -Force "$PSScriptRoot\*" "$root\src"
Copy-Item -Force "$PSScriptRoot\..\tgz\*.tgz" "$root\tgz"
Copy-Item -Recurse -Force (Split-Path (Get-Command node.exe).Source) "$root\节点 Node"
$node = "$root\节点 Node\node.exe"
if ($env:TASK -ne 'user') {
  & $node "$root\src\verify.mjs" "admin-$env:TASK" $env:TASK
  exit $LASTEXITCODE
}
# 普通账号：浏览器放在所有用户可读的位置
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
Push-Location "$root\src"
npm init -y | Out-Null
npm install --no-audit --no-fund playwright-core
npx.cmd playwright-core install chromium --no-shell
node -e "process.stdout.write(require('playwright-core').chromium.executablePath())" | Set-Content -NoNewline "$root\chromium-path.txt"
Pop-Location
$plain = 'Aa1!' + [guid]::NewGuid().ToString('N')
Write-Host "::add-mask::$plain"
$secure = ConvertTo-SecureString $plain -AsPlainText -Force
New-LocalUser -Name '张三' -Password $secure -PasswordNeverExpires | Out-Null
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member '张三' -ErrorAction SilentlyContinue
icacls "$root\results" /grant '*S-1-5-32-545:(OI)(CI)M' | Out-Null
$cred = [pscredential]::new("$env:COMPUTERNAME\张三", $secure)
$p = Start-Process -FilePath $node -ArgumentList @("$root\src\verify.mjs", 'zhangsan', 'chromium') -Credential $cred -LoadUserProfile `
  -WorkingDirectory $root -PassThru -RedirectStandardOutput "$root\results\user.log" -RedirectStandardError "$root\results\user.err.log"
$null = $p.Handle
if (-not $p.WaitForExit(600000)) { $p.Kill() }
Get-Content "$root\results\user.log", "$root\results\user.err.log" -Encoding utf8
exit $p.ExitCode
