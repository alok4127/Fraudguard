param([int]$Port=18096,[switch]$IncludeLoad)
$ErrorActionPreference='Stop'
$root=$PSScriptRoot
$url="http://127.0.0.1:$Port/api"
$store=Join-Path $env:TEMP ('fg-restart-'+[guid]::NewGuid().ToString('N'))
$headers=@{'X-FraudGuard'='console'}
$originalDemo=$env:FG_LIVE_DEMO
$originalBackup=$env:FG_BACKUP_INITIAL_MS

function SignIn($role) {
 $password=[Environment]::GetEnvironmentVariable("FG_$($role.ToUpper())_PASSWORD")
 $body=@{username=$role;password=$password}|ConvertTo-Json
 $null=Invoke-RestMethod "$url/login" -Method Post -ContentType 'application/json' -Headers $headers -Body $body -SessionVariable auth
 return $auth
}
function Post($path,$body,$auth) {
 Invoke-RestMethod "$url/$path" -Method Post -Headers $headers -ContentType 'application/json' -Body ($body|ConvertTo-Json -Compress) -WebSession $auth
}
function ConfirmIdentity($role,$auth) {
 $null=Post 'reauth' @{username=$role;password=[Environment]::GetEnvironmentVariable("FG_$($role.ToUpper())_PASSWORD")} $auth
}
function AssertForbidden($path,$body,$auth) {
 try { $null=Post $path $body $auth; throw 'Unexpected authorization success' }
 catch {if(!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 403){throw}}
}

try {
 $env:FG_LIVE_DEMO='false'
 $env:FG_BACKUP_INITIAL_MS='600000'
 foreach ($run in 1,2) {
   $server=& "$root/Start-FraudGuard.ps1" -Port $Port -NoBrowser -Quiet -PassThru -NoImport -StoreDirectory $store
   if (!$server) {throw 'Choose an unused port for this test.'}
   try {
     $session=SignIn 'admin'
     $before=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
     if (!(Invoke-RestMethod "$url/ready").databaseWritable){throw 'Readiness did not verify writes'}
     if ($run -eq 2) {
       $restored=Invoke-RestMethod "$url/transactions/$last" -WebSession $session
       $case=Invoke-RestMethod "$url/cases/$caseId" -WebSession $session
       $rules=Invoke-RestMethod "$url/rules" -WebSession $session
       if (!($case.detail.events | Where-Object note -eq 'Disposable encrypted investigation note')) {throw 'Encrypted note not recovered'}
       if (!(Invoke-RestMethod "$url/security/alerts" -WebSession $session)){throw 'Alert history not recovered'}
       if ($restored.payment.id -ne $last -or $before -ne $after -or $case.record.assignee -ne 'reviewer' -or $rules.version -ne $rulesVersion) {throw 'Payments, cases or rules did not survive restart.'}
     }
     $ids=(Post 'simulator/scenarios/combined-risk/run' @{} $session).ids
     $last=$ids[-1]
     $after=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
     if ($after -ne ($before+6)) {throw 'Unexpected ledger growth.'}
     if ($run -eq 1) {
       $caseId=(Invoke-RestMethod "$url/transactions/$last" -WebSession $session).caseId
       $case=Invoke-RestMethod "$url/cases/$caseId" -WebSession $session
       $null=Post "cases/$caseId/assign" @{assignee='reviewer';version=$case.record.version} $session
       $review=SignIn 'reviewer'
       $case=Invoke-RestMethod "$url/cases/$caseId" -WebSession $review
       $null=Post "cases/$caseId/actions" @{action='NOTE';note='Disposable encrypted investigation note';version=$case.record.version} $review
       $case=Invoke-RestMethod "$url/cases/$caseId" -WebSession $review
       if (!($case.detail.events | Where-Object note -eq 'Disposable encrypted investigation note')) {throw 'Encrypted note not readable'}
       $rules=Invoke-RestMethod "$url/rules" -WebSession $session
       $rule=$rules.items | Where-Object id -eq 'AMOUNT'
       $change=@{id=$rule.id;weight=$rule.weight+1;enabled=$rule.enabled;version=$rules.version}
       AssertForbidden 'rules' $change $session
       ConfirmIdentity 'admin' $session
       $proposal=(Post 'rules' $change $session).id
       AssertForbidden "rules/proposals/$proposal/decision" @{approve=$true} $session
       if (!(Invoke-RestMethod "$url/security/alerts" -WebSession $session)){throw 'Denied administrative action was not reported'}
       ConfirmIdentity 'reviewer' $review
       $null=Post "rules/proposals/$proposal/decision" @{approve=$true} $review
       $updated=Invoke-RestMethod "$url/rules" -WebSession $session
       $rulesVersion=$updated.version
       if ($rulesVersion -ne ($rules.version+1)){throw 'Independent approval did not publish change'}
       $analyst=SignIn 'analyst'
       try {$null=Invoke-RestMethod "$url/cases/$caseId" -WebSession $analyst;throw 'Case access unexpectedly allowed'}
       catch{if(!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 403){throw}}
       Write-Host 'Independent approval, reauthentication and case ownership passed.'
     }
     Write-Host "Run $run verified $before -> $after payments."
     if ($IncludeLoad -and $run -eq 2) {
       & node "$root/Test-Live.mjs" "$Port"
       if ($LASTEXITCODE) {throw 'Live API checks failed.'}
     }
     if ($run -eq 2) {
       ConfirmIdentity 'admin' $session
       $snapshotAfter=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
       $backup=(Post 'backups/run' @{} $session).file
       if (!(Invoke-RestMethod "$url/audit/integrity" -WebSession $session).valid) {throw 'Audit verification failed'}
     }
   } finally {
     if (!$server.HasExited) { $server.Kill(); $server.WaitForExit() }
   }
 }
 $restore=Join-Path $store 'restored'
 $java=Join-Path $env:JAVA_HOME 'bin/java.exe'
 if(!(Test-Path -LiteralPath $java)){throw 'Set JAVA_HOME for restoration test'}
 & $java -jar "$root/backend/target/desktop/fraudguard-1.0.0.jar" --restore-backup (Join-Path (Join-Path $store 'backups') $backup) $restore
 if($LASTEXITCODE){throw 'Encrypted restoration failed'}
 $server=& "$root/Start-FraudGuard.ps1" -Port $Port -NoBrowser -Quiet -PassThru -StoreDirectory $restore
 try {
   $session=SignIn 'admin'
   $total=(Invoke-RestMethod "$url/risk/overview" -WebSession $session).counts.total
   if($total -ne $snapshotAfter -or !(Invoke-RestMethod "$url/audit/integrity" -WebSession $session).valid){throw 'Restored ledger verification failed'}
   $restoredRules=Invoke-RestMethod "$url/rules" -WebSession $session
   if($restoredRules.version -ne $rulesVersion){throw 'Restored rules verification failed'}
   $case=Invoke-RestMethod "$url/cases/$caseId" -WebSession $session
   if (!($case.detail.events | Where-Object note -eq 'Disposable encrypted investigation note')) {throw 'Encrypted note not restored'}
   Write-Host "Encrypted backup restored $total payments, current rules and verified audit history."
 } finally {if($server -and !$server.HasExited){$server.Kill();$server.WaitForExit()}}
 Write-Host 'Restart and subsequent writes passed.'
} finally { $env:FG_LIVE_DEMO=$originalDemo; $env:FG_BACKUP_INITIAL_MS=$originalBackup }
