param([ValidateSet('start','stop','login','status')][string]$Action='start',[switch]$LocalOnly,[switch]$NoOpen)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
$runtime=Join-Path $taskRoot '.runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$statePath=Join-Path $runtime 'processes.json'
$config=Join-Path $runtime 'cloudpub.toml'
$clo=Join-Path $taskRoot '.tools\cloudpub\clo.exe'
$serverFile=Join-Path $taskRoot 'dist\server\index.mjs'
$tunnelRunner=Join-Path $taskRoot 'scripts\tunnel.mjs'
$state=@{server=$null;tunnel=$null;url=$null}
if(Test-Path -LiteralPath $statePath){try{$saved=Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json; $state.server=$saved.server;$state.tunnel=$saved.tunnel;$state.url=$saved.url}catch{}}
function Save-State { $state | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $statePath -Encoding utf8 }
function Get-CloudPubResources {
  $ErrorActionPreference='Continue'
  $result=(& $clo --conf $config ls 2>&1 | Out-String)
  $script:cloudPubExit=$LASTEXITCODE
  return $result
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
if($Action -eq 'stop'){
  foreach($name in @('tunnel','server')){
    $marker=if($name -eq 'tunnel'){$tunnelRunner}else{$serverFile}
    $proc=Get-OwnedProcess $state[$name] $marker
    if($proc){
      if($name -eq 'tunnel'){
        $children=Get-CimInstance Win32_Process -Filter "ParentProcessId = $($proc.Id) AND Name = 'clo.exe'"
        foreach($child in $children){if($child.CommandLine.Contains($config)){Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue}}
      }
      Stop-Process -Id $proc.Id -ErrorAction SilentlyContinue;$proc.WaitForExit(5000) | Out-Null;Write-Host "Stopped demo $name (PID $($proc.Id))."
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
$localUrl='http://127.0.0.1:3000'
if(!(Get-OwnedProcess $state.server $serverFile)){
  $occupied=Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
  if($occupied){throw 'Port 3000 is used by another process. Close that server before starting the demo.'}
  $proc=Start-Process -FilePath $node -ArgumentList ('"{0}"' -f $serverFile) -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'server.log') -RedirectStandardError (Join-Path $runtime 'server-error.log')
  $state.server=@{pid=$proc.Id;startedAt=$proc.StartTime.ToUniversalTime().ToString('o')};Save-State
}
$ready=$false
for($i=0;$i -lt 30;$i++){
  try{$health=Invoke-RestMethod "$localUrl/api/health" -TimeoutSec 2;if($health.app -eq 'ozon-fresh-week'){$ready=$true;break}}catch{}
  Start-Sleep -Milliseconds 200
}
if(!$ready){throw 'Demo server did not start. See .runtime/server-error.log.'}
Write-Host "Local demo: $localUrl" -ForegroundColor Cyan
if(!$health.configured){Write-Warning 'Polza key is missing in .env.local. The interface works; AI selection needs configuration.'}
$openUrl=$localUrl
if(!$LocalOnly){
  if(!(Test-Path -LiteralPath $clo)){Write-Warning 'CloudPub client missing. See docs/DEMO_GUIDE.md.'}
  else{
    # A project-specific config publishes only this app, never other account services.
    $listing=Get-CloudPubResources
    if($script:cloudPubExit -ne 0){
      Write-Host 'CloudPub needs sign-in. Run setup-cloudpub.cmd once, then start-demo.cmd again.' -ForegroundColor Yellow
      Write-Host 'The local demo is ready. No public URL has been issued yet.'
    }else{
      if(!(Get-OwnedProcess $state.tunnel $tunnelRunner)){
        $hasPublication=$listing -match 'ozon-fresh|127\.0\.0\.1:3000'
        $arguments=@(('"{0}"' -f $tunnelRunner))
        if(!$hasPublication){$arguments+='--publish'}
        $proc=Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'tunnel.log') -RedirectStandardError (Join-Path $runtime 'tunnel-error.log')
        $state.tunnel=@{pid=$proc.Id;startedAt=$proc.StartTime.ToUniversalTime().ToString('o')};Save-State
      }
      for($i=0;$i -lt 35;$i++){
        $listing=Get-CloudPubResources
        $urls=[regex]::Matches($listing,'https://[a-zA-Z0-9.-]+\.cloudpub\.(ru|net)')
        if($urls.Count -gt 0){$state.url=$urls[0].Value;break}
        Start-Sleep -Milliseconds 300
      }
      if($state.url){
        try{
          $publicHealth=Invoke-RestMethod "$($state.url)/api/health" -TimeoutSec 15
          if($publicHealth.app -ne 'ozon-fresh-week'){throw 'Unexpected public response'}
          $openUrl=$state.url
          Write-Host "Public HTTPS: $openUrl" -ForegroundColor Green
          $openUrl | Set-Content -LiteralPath (Join-Path $runtime 'public-url.txt') -Encoding utf8
        }catch{Write-Warning 'Tunnel started but public access is not verified. Check .runtime/tunnel-error.log.'}
      }else{Write-Warning 'CloudPub has not returned a public URL. Check .runtime/tunnel-error.log.'}
      Save-State
    }
  }
}
if(!$NoOpen){Start-Process $openUrl}
Write-Host 'Keep your laptop and internet on. To stop this demo, run stop-demo.cmd.'
