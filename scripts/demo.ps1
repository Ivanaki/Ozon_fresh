param([ValidateSet('start','stop','login','status')][string]$Action='start',[switch]$LocalOnly,[switch]$NoOpen)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
$runtime=Join-Path $taskRoot '.runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
# Serialize start/stop so two double-clicks cannot race on processes.json.
# Keep the lock file in place; closing the handle releases the lock.
try{$launcherLock=[IO.File]::Open((Join-Path $runtime 'launcher.lock'),'OpenOrCreate','ReadWrite','None')}
catch [IO.IOException]{Write-Host 'A demo launcher is already running. Wait for it to finish before starting or stopping again.';exit 0}
try {
$statePath=Join-Path $runtime 'processes.json'
$config=Join-Path $runtime 'cloudpub.toml'
$vpnConfig=Join-Path $runtime 'cloudpub-vpn.toml'
$clo=Join-Path $taskRoot '.tools\cloudpub\clo.exe'
$serverFile=Join-Path $taskRoot 'dist\server\index.mjs'
$tunnelRunner=Join-Path $taskRoot 'scripts\tunnel.mjs'
$tunnelLog=Join-Path $runtime 'tunnel.log'
$tunnelError=Join-Path $runtime 'tunnel-error.log'
$state=@{server=$null;tunnel=$null;url=$null}
if(Test-Path -LiteralPath $statePath){try{$saved=Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json; $state.server=$saved.server;$state.tunnel=$saved.tunnel;$state.url=$saved.url}catch{}}
function Write-RuntimeText([string]$file,[string]$content) {
  $pending=$file+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
  try{
    [IO.File]::WriteAllText($pending,$content,[Text.UTF8Encoding]::new($false))
    for($attempt=0;$attempt -lt 25;$attempt++){
      try{
        if([IO.File]::Exists($file)){[IO.File]::Replace($pending,$file,[System.Management.Automation.Language.NullString]::Value)}
        else{[IO.File]::Move($pending,$file)}
        return
      }catch [IO.IOException]{if($attempt -eq 24){throw};Start-Sleep -Milliseconds 100}
    }
  }finally{if([IO.File]::Exists($pending)){[IO.File]::Delete($pending)}}
}
function Save-State {Write-RuntimeText $statePath ($state | ConvertTo-Json -Depth 5)}
function Get-ServerAtPort([int]$port) {
  $owners=@(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
  if(!$owners.Count){return $null}
  $message="Port $port is used by another process. Close that server before starting the demo."
  if($owners.Count -ne 1){throw $message}
  $details=Get-CimInstance Win32_Process -Filter "ProcessId = $($owners[0])"
  $escaped=[regex]::Escape($serverFile)
  $scriptArgument='(?i)(?:^|\s)(?:"'+$escaped+'"|'+$escaped+')(?=\s|$)'
  if(!$details -or $details.Name -ne 'node.exe' -or !$details.CommandLine -or $details.CommandLine -notmatch $scriptArgument){throw $message}
  return Get-Process -Id $owners[0] -ErrorAction Stop
}
function Get-OwnedProcess($record,[string]$marker) {
  if(!$record){return $null}
  $proc=Get-Process -Id $record.pid -ErrorAction SilentlyContinue
  if(!$proc){return $null}
  if([Math]::Abs(($proc.StartTime.ToUniversalTime()-[DateTime]::Parse($record.startedAt).ToUniversalTime()).TotalSeconds)-gt 2){return $null}
  $details=Get-CimInstance Win32_Process -Filter "ProcessId = $($record.pid)"
  if(!$details.CommandLine -or !$details.CommandLine.Contains($marker)){return $null}
  return $proc
}
function Stop-DemoTunnel($proc) {
  $children=Get-CimInstance Win32_Process -Filter "ParentProcessId = $($proc.Id) AND Name = 'clo.exe'"
  foreach($child in $children){
    if($child.CommandLine -and ($child.CommandLine.Contains($config) -or $child.CommandLine.Contains($vpnConfig))){
      Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
    }
  }
  Stop-Process -Id $proc.Id -ErrorAction SilentlyContinue
  $proc.WaitForExit(5000) | Out-Null
  Remove-Item -LiteralPath $vpnConfig -Force -ErrorAction SilentlyContinue
}
function Read-TunnelResult($lines) {
  foreach($line in $lines){
    if($line -match '^CloudPub ready \((direct|VPN)\): (https://[a-zA-Z0-9.-]+\.cloudpub\.(?:ru|net))$'){
      return @{route=$Matches[1];url=$Matches[2]}
    }
  }
}
if($Action -eq 'stop'){
  foreach($name in @('tunnel','server')){
    $marker=if($name -eq 'tunnel'){$tunnelRunner}else{$serverFile}
    $proc=Get-OwnedProcess $state[$name] $marker
    if($proc){
      if($name -eq 'tunnel'){Stop-DemoTunnel $proc}
      else{Stop-Process -Id $proc.Id -ErrorAction SilentlyContinue;$proc.WaitForExit(5000) | Out-Null}
      Write-Host "Stopped demo $name (PID $($proc.Id))."
    }
    $state[$name]=$null
  }
  Save-State
  exit 0
}
if($Action -eq 'status'){
  Write-Host ('Server: '+[bool](Get-OwnedProcess $state.server $serverFile))
  Write-Host ('Tunnel: '+[bool](Get-OwnedProcess $state.tunnel $tunnelRunner))
  if($state.url){Write-Host ('Public URL: '+$state.url)}
  exit 0
}
if($Action -eq 'login'){
  if(!(Test-Path -LiteralPath $clo)){throw 'CloudPub client missing. See docs/DEMO_GUIDE.md.'}
  Write-Host 'Sign in to your CloudPub account. Your password is entered privately in this window.'
  & $clo --conf $config login
  if($LASTEXITCODE -ne 0){throw 'CloudPub sign-in was not completed.'}
  Write-Host 'Sign-in complete. Run start-demo.cmd to publish the demo.'
  exit 0
}
if(!(Test-Path -LiteralPath $serverFile)){throw 'Built demo missing. Run npm install and npm run build first.'}
$node=(Get-Command node.exe -ErrorAction Stop).Source
$demoPorts=Get-Content -Raw -LiteralPath (Join-Path $taskRoot 'shared/demo-ports.json') | ConvertFrom-Json
$localPort=[int]$demoPorts.windows
$localUrl="http://127.0.0.1:$localPort"
if(!(Get-OwnedProcess $state.server $serverFile)){
  $proc=Get-ServerAtPort $localPort
  if($proc){Write-Host "Reusing this project's running server (PID $($proc.Id))."}
  else{
    $previousPort=$env:PORT
    try {
      $env:PORT=[string]$localPort
      $proc=Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $serverFile) -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'server.log') -RedirectStandardError (Join-Path $runtime 'server-error.log')
    } finally {$env:PORT=$previousPort}
  }
  $state.server=@{pid=$proc.Id;startedAt=$proc.StartTime.ToUniversalTime().ToString('o')};Save-State
}
$ready=$false
for($i=0;$i -lt 30;$i++){
  try{$health=Invoke-RestMethod "$localUrl/api/health" -TimeoutSec 2;if($health.app -eq 'ozon-fresh-week'){$ready=$true;break}}catch{}
  if($proc -and $proc.HasExited){break}
  Start-Sleep -Milliseconds 200
}
if(!$ready){throw "Demo server did not start at $localUrl. See .runtime/server-error.log."}
Write-Host "Local demo: $localUrl" -ForegroundColor Cyan
if(!$health.configured){Write-Warning 'Polza key is missing in .env.local. The interface works; AI selection needs configuration.'}
$openUrl=$localUrl
if(!$LocalOnly){
  if(!(Test-Path -LiteralPath $clo)){Write-Warning 'CloudPub client missing. See docs/DEMO_GUIDE.md.'}
  elseif(!(Test-Path -LiteralPath $config)){Write-Warning 'CloudPub needs sign-in. Run setup-cloudpub.cmd once, then start-demo.cmd again.'}
  else{
    $tunnel=Get-OwnedProcess $state.tunnel $tunnelRunner
    $result=$null
    if($tunnel){
      $result=Read-TunnelResult (Get-Content -LiteralPath $tunnelLog -ErrorAction SilentlyContinue)
      if($result){
        & $node $tunnelRunner --verify $result.url $result.route
        if($LASTEXITCODE -ne 0){$result=$null}
      }
      if(!$result){Stop-DemoTunnel $tunnel}
    }
    if(!$result){
      Write-Host 'CloudPub: trying direct connection.'
      $tunnel=Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $tunnelRunner) -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $tunnelLog -RedirectStandardError $tunnelError
      $state.tunnel=@{pid=$tunnel.Id;startedAt=$tunnel.StartTime.ToUniversalTime().ToString('o')};Save-State
      $deadline=[DateTime]::UtcNow.AddSeconds(65)
      $announcedVpn=$false
      while(!$tunnel.HasExited -and [DateTime]::UtcNow -lt $deadline){
        $lines=@(Get-Content -LiteralPath $tunnelLog -Tail 50 -ErrorAction SilentlyContinue)
        if(!$announcedVpn -and $lines -match '^CloudPub: trying VPN proxy '){
          Write-Host ($lines -match '^CloudPub: trying VPN proxy ' | Select-Object -First 1)
          $announcedVpn=$true
        }
        $result=Read-TunnelResult $lines
        if($result){break}
        Start-Sleep -Milliseconds 300
      }
    }
    if($result){
      $state.url=$result.url
      if($result.route -eq 'direct'){$openUrl=$result.url}
      else{Write-Host 'CloudPub is connected through VPN.'}
      Write-Host "Public HTTPS: $($result.url)" -ForegroundColor Green
      Write-RuntimeText (Join-Path $runtime 'public-url.txt') $result.url
    }else{
      if(!$tunnel.HasExited){Stop-DemoTunnel $tunnel}
      $state.tunnel=$null
      $state.url=$null
      $reason=Get-Content -LiteralPath $tunnelError -Tail 1 -ErrorAction SilentlyContinue
      if($reason -notmatch '^CloudPub: Set the local address'){
        Remove-Item -LiteralPath (Join-Path $runtime 'public-url.txt') -Force -ErrorAction SilentlyContinue
      }
      if($reason -match '^CloudPub (?:needs sign-in|configuration is missing)|^CloudPub: Set the local address'){Write-Warning $reason}
      else{Write-Warning 'CloudPub failed on both routes. The local demo is ready. Check .runtime/tunnel-error.log.'}
    }
    Save-State
  }
}
if(!$NoOpen){Start-Process $openUrl}
Write-Host 'Keep your laptop and internet on. To stop this demo, run stop-demo.cmd.'
} finally {$launcherLock.Dispose()}
