$ErrorActionPreference='Stop'
$launcher=Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts/demo.ps1'
$tokens=$null;$parseErrors=$null
$tree=[System.Management.Automation.Language.Parser]::ParseFile($launcher,[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw ($parseErrors | Out-String)}
foreach($name in @('Write-RuntimeText','Save-State','Get-ServerAtPort')){
  $definition=$tree.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
  if($definition){Invoke-Expression $definition.Extent.Text}
}
$testRoot=Join-Path ([IO.Path]::GetTempPath()) ('ozon-launcher-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$statePath=Join-Path $testRoot 'processes.json'
$readyPath=Join-Path $testRoot 'locked'
$state=@{server=@{pid=123;startedAt='2026-11-15T00:00:00Z'};tunnel=$null;url=$null}
$lockJob=$null;$fixture=$null;$guard=$null
try {
  # Reproduce the screenshot: another process temporarily holds processes.json.
  [IO.File]::WriteAllText($statePath,'{}')
  $lockJob=Start-Job -ArgumentList $statePath,$readyPath -ScriptBlock {
    param($file,$ready)
    $handle=[IO.File]::Open($file,'Open','ReadWrite','None')
    try {[IO.File]::WriteAllText($ready,'ready');Start-Sleep -Milliseconds 700}
    finally {$handle.Dispose()}
  }
  $deadline=[DateTime]::UtcNow.AddSeconds(10)
  while(!(Test-Path -LiteralPath $readyPath)){
    if([DateTime]::UtcNow -gt $deadline){throw 'File-lock fixture did not start.'}
    Start-Sleep -Milliseconds 20
  }
  Save-State
  if((Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json).server.pid -ne 123){throw 'State was lost after a temporary lock.'}
  Write-Host 'PASS: state survives a temporary file lock'

  # A second launcher must leave state untouched while another launcher owns it.
  $scripts=Join-Path $testRoot 'scripts';$runtime=Join-Path $testRoot '.runtime'
  New-Item -ItemType Directory -Path $scripts,$runtime | Out-Null
  $copy=Join-Path $scripts 'demo.ps1';Copy-Item -LiteralPath $launcher -Destination $copy
  $guard=[IO.File]::Open((Join-Path $runtime 'launcher.lock'),'OpenOrCreate','ReadWrite','None')
  $output=& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $copy -Action status 2>&1
  if($LASTEXITCODE -ne 0 -or "$output" -notmatch 'already running'){throw "Concurrent launcher was not guarded: $output"}
  if(Test-Path -LiteralPath (Join-Path $runtime 'processes.json')){throw 'Concurrent launcher changed state.'}
  $guard.Dispose();$guard=$null
  Write-Host 'PASS: concurrent launcher exits without changing state'

  # Use a real listener on an ephemeral port, never the live demo's port 3000.
  $serverFile=Join-Path $testRoot 'server.mjs';$portFile=Join-Path $testRoot 'port.txt'
  [IO.File]::WriteAllText($serverFile,"import http from 'node:http';import fs from 'node:fs';const s=http.createServer((q,r)=>r.end('ok'));s.listen(0,'127.0.0.1',()=>fs.writeFileSync(process.argv[2],String(s.address().port)));")
  $fixture=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList ('"{0}" "{1}"' -f $serverFile,$portFile) -WindowStyle Hidden -PassThru
  $deadline=[DateTime]::UtcNow.AddSeconds(10)
  while(!(Test-Path -LiteralPath $portFile)){
    if([DateTime]::UtcNow -gt $deadline){throw 'Listener fixture did not start.'}
    Start-Sleep -Milliseconds 20
  }
  $port=[int][IO.File]::ReadAllText($portFile)
  $found=Get-ServerAtPort $port
  if(!$found -or $found.Id -ne $fixture.Id){throw 'Launcher did not rediscover its own listener.'}
  $serverFile=$serverFile+'.other'
  $rejected=$false
  try {Get-ServerAtPort $port | Out-Null}catch {$rejected=$true}
  if(!$rejected){throw 'Launcher accepted an unrelated listener.'}
  $fixture.Refresh();if($fixture.HasExited){throw 'Unrelated listener was terminated.'}
  Write-Host 'PASS: own listener is reused; unrelated listener is preserved'
} finally {
  if($guard){$guard.Dispose()}
  if($fixture -and !$fixture.HasExited){Stop-Process -Id $fixture.Id}
  if($lockJob){Stop-Job $lockJob;Remove-Job $lockJob -Force}
  # Delete only the fixture directory created above, after checking its boundary.
  $resolved=[IO.Path]::GetFullPath($testRoot)
  $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if(!$resolved.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolved) -notlike 'ozon-launcher-*'){throw 'Unexpected fixture path.'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
