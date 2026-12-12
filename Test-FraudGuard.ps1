param([int]$Port=18096,[switch]$IncludeLoad)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$url="http://127.0.0.1:$Port/api"
$store=Join-Path $env:TEMP ('fg-restart-'+[guid]::NewGuid().ToString('N'))
$headers=@{'X-FraudGuard'='console'}
$originalDemo=$env:FG_LIVE_DEMO
try {
 $env:FG_LIVE_DEMO='false'
 foreach ($run in 1,2) {
   $server=& "$root/Start-FraudGuard.ps1" -Port $Port -NoBrowser -Quiet -PassThru -StoreDirectory $store
   if (!$server) {throw 'Choose an unused port for this test.'}
   try {
     $body=@{username='admin';password=$env:FG_ADMIN_PASSWORD}|ConvertTo-Json
     $null=Invoke-RestMethod "$url/login" -Method Post -ContentType 'application/json' -Headers $headers -Body $body -SessionVariable session
     $before=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
     if ($run -eq 2) {
       $restored=Invoke-RestMethod "$url/transactions/$last" -WebSession $session
       if ($restored.payment.id -ne $last -or $before -ne $after) {throw 'Ledger did not survive restart.'}
     }
     $ids=(Invoke-RestMethod "$url/simulator/scenarios/combined-risk/run" -Method Post -ContentType 'application/json' -Headers $headers -Body '{}' -WebSession $session).ids
     $last=$ids[-1]
     $after=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
     if ($after -ne ($before+6)) {throw 'Unexpected ledger growth.'}
     Write-Host "Run $run verified $before -> $after payments."
     if ($IncludeLoad -and $run -eq 2) {
       & node "$root/Test-Live.mjs" "$Port"
       if ($LASTEXITCODE) {throw 'Live API checks failed.'}
     }
   } finally {
     if (!$server.HasExited) { $server.Kill(); $server.WaitForExit() }
   }
 }
 Write-Host 'Restart and subsequent writes passed.'
} finally { $env:FG_LIVE_DEMO=$originalDemo }
