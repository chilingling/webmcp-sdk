$ErrorActionPreference = 'Continue'
$node = 'C:\poc\节点 Node\node.exe'
$src = 'C:\poc\src'
$share = 'C:\poc\share'
function Start-As([string]$user, [string]$log, [string[]]$nodeArgs) {
  $cred = Import-Clixml "$env:RUNNER_TEMP\$user.xml"
  Start-Process -FilePath $node -ArgumentList $nodeArgs -Credential $cred -LoadUserProfile -WorkingDirectory 'C:\poc' -PassThru `
    -RedirectStandardOutput "C:\poc\results\$log.log" -RedirectStandardError "C:\poc\results\$log.err.log"
}
if ($env:TASK -eq 'user-flow') {
  $flow = Start-As '张三' 'user-zhangsan' @("$src\browser.mjs", 'zhangsan', 'chromium')
  if (-not $flow.WaitForExit(600000)) { $flow.Kill() }
  Get-ChildItem C:\poc\results\*.log | ForEach-Object { Write-Host "===== $($_.Name)"; Get-Content $_ -Encoding utf8 }
  exit 0
}
$owner = Start-As '张三' 'pipe-owner' @("$src\browser.mjs", 'zhangsan-hold', 'none', 'chromium')
$deadline = (Get-Date).AddMinutes(5)
while (-not (Test-Path "$share\pipe.json") -and -not $owner.HasExited -and (Get-Date) -lt $deadline) { Start-Sleep 1 }
if (Test-Path "$share\pipe.json") {
  $probe = Start-As 'otheruser' 'probe-otheruser' @("$src\probe.mjs", 'otheruser', 'denied')
  if (-not $probe.WaitForExit(90000)) { $probe.Kill() }
  $same = Start-As '张三' 'probe-same' @("$src\probe.mjs", 'same-user', 'observe')
  if (-not $same.WaitForExit(90000)) { $same.Kill() }
  node "$src\probe.mjs" admin observe
} else { Write-Host 'pipe.json 未出现' }
New-Item "$share\probe-done" -ItemType File -Force | Out-Null
if (-not $owner.WaitForExit(120000)) { $owner.Kill() }
Get-ChildItem C:\poc\results\*.log | ForEach-Object { Write-Host "===== $($_.Name)"; Get-Content $_ -Encoding utf8 }
