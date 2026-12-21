param([int]$Port=18201)
$ErrorActionPreference='Stop'
$store=Join-Path $env:TEMP ('fg-login-'+[guid]::NewGuid().ToString('N'))
$env:FG_LIVE_DEMO='false'
$url="http://127.0.0.1:$Port"
function Submit($path,$code,$password='admin'){
 Invoke-RestMethod "$url/api/$path" -Method Post -Headers @{'X-FraudGuard'='console'} -ContentType application/json -Body (@{username='admin';password=$password;otp=$code}|ConvertTo-Json) -WebSession $session
}
try {
 $server=& "$PSScriptRoot/Start-FraudGuard.ps1" -LocalDemoLogin -NoImport -NoBrowser -Quiet -Port $Port -PassThru -StoreDirectory $store
 if (!$server) {throw 'Use an unused test port'}
 $session=New-Object Microsoft.PowerShell.Commands.WebRequestSession
 $ready=Invoke-RestMethod "$url/api/ready"
 if (!$ready.localDemoLogin -or !$ready.databaseWritable) {throw 'Wrong mode'}
 foreach($wrong in '','123456'){
   try {Submit login $wrong; throw 'Bad code accepted'} catch {if ([int]$_.Exception.Response.StatusCode -ne 401){throw}}
 }
 try {Submit login admin wrong; throw 'Bad password accepted'} catch {if ([int]$_.Exception.Response.StatusCode -ne 401){throw}}
 $result=Submit login admin
 if ($result.role -ne 'admin') {throw 'Admin sign-in failed'}
 Submit reauth admin
 if ((Invoke-RestMethod "$url/api/me" -WebSession $session).role -ne 'admin'){throw 'No session'}
 if ((Invoke-WebRequest -UseBasicParsing "$url/demo-login.js").Content -notmatch 'all three fields'){throw 'Missing hint'}
 "PASS: login, bad password, missing and incorrect code, admin session, reauthentication, demo hint"
} finally {if ($server -and !$server.HasExited){$server.Kill();$server.WaitForExit()}}
