param([int]$Port=8096,[switch]$NoBrowser,[switch]$Quiet,[string]$DatabaseUrl,[switch]$KeepAlive,[switch]$NoImport,
      [string]$StoreDirectory=(Join-Path $env:LOCALAPPDATA 'FraudGuard'),[switch]$PassThru,[switch]$LocalDemoLogin)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$jarNames=@('backend/target/fraudguard-1.0.0.jar','backend/target/desktop/fraudguard-1.0.0.jar','backend/target/fraudguard.jar','backend/target/fraudguard-desktop.jar')
$jar=Join-Path $PSScriptRoot 'backend/target/desktop/fraudguard-1.0.0.jar'
# A running desktop demo can keep the Maven package open during an update.
# Use the staged desktop archive until the next local Maven rebuild.
$stagedJar=Join-Path $PSScriptRoot 'backend/target/fraudguard-desktop.jar'
if ((Test-Path -LiteralPath $stagedJar) -and
    (!(Test-Path -LiteralPath $jar) -or (Get-Item -LiteralPath $stagedJar).LastWriteTimeUtc -gt (Get-Item -LiteralPath $jar).LastWriteTimeUtc)) {
 $jar=$stagedJar
}
if (!(Test-Path -LiteralPath $jar)) {throw 'Build the application first using the instructions in README.md.'}
$javaChoices=@()
if ($env:JAVA_HOME) {$javaChoices+=Join-Path $env:JAVA_HOME 'bin/java.exe'}
$javaChoices+=@(Get-ChildItem "$env:ProgramFiles/Eclipse Adoptium","$env:ProgramFiles/Java" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {Join-Path $_.FullName 'bin/java.exe'})
$javaChoices+=(Get-Command java -ErrorAction SilentlyContinue).Source
$java=$javaChoices | Where-Object {$_ -and (Test-Path -LiteralPath $_) -and (Get-Item $_).VersionInfo.ProductMajorPart -ge 21} | Select-Object -First 1
if (!$java){throw 'Install a Java 21 or newer runtime, then reopen this launcher.'}
$env:JAVA_HOME=Split-Path (Split-Path $java -Parent) -Parent
# Serialise desktop launches until a server is ready, including first-run key creation.
$gate = [Threading.Mutex]::new($false, "Local\FraudGuard-Start-$Port")
$ownsGate = $false
try {
 try {
   $ownsGate = $gate.WaitOne(0)
   if (!$ownsGate) {
     if (!$Quiet) {Write-Host "Another launcher is starting FraudGuard. Waiting for it to finish..."}
     $ownsGate = $gate.WaitOne([TimeSpan]::FromMinutes(2))
   }
 } catch [Threading.AbandonedMutexException] { $ownsGate = $true }
 if (!$ownsGate) {throw "Another launch is still in progress on port $Port. Check .local/server-$Port.log."}

$local=Join-Path $PSScriptRoot '.local'
[void][IO.Directory]::CreateDirectory($local)
foreach ($role in 'admin','analyst','reviewer') {
 $file=Join-Path $local "$role.cred"
 if (!(Test-Path -LiteralPath $file)) {
   $secret=[Guid]::NewGuid().ToString('N')
   ConvertTo-SecureString $secret -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $file
 }
 $secured=Get-Content -LiteralPath $file | ConvertTo-SecureString
 $password=[System.Net.NetworkCredential]::new('', $secured).Password
 [Environment]::SetEnvironmentVariable("FG_$($role.ToUpper())_PASSWORD",$password,'Process')
}
foreach ($name in 'audit','backup') {
 $file=Join-Path $local "$name.cred"
 if (!(Test-Path -LiteralPath $file)) {
   $bytes=New-Object byte[] 32
   $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
   try {$rng.GetBytes($bytes)} finally {$rng.Dispose()}
   ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $file
 }
 $key=[System.Net.NetworkCredential]::new('',(Get-Content -LiteralPath $file | ConvertTo-SecureString)).Password
 [Environment]::SetEnvironmentVariable("FG_$($name.ToUpper())_KEY",$key,'Process')
}
$env:FG_MODE='demo'
$env:FG_LOCAL_DEMO_LOGIN=([bool]$LocalDemoLogin).ToString().ToLowerInvariant()
if ($LocalDemoLogin) {
 $env:SERVER_SERVLET_SESSION_COOKIE_NAME='FGDESKTOP'
 $env:FG_ADMIN_PASSWORD='admin'
} else {
 $env:SERVER_SERVLET_SESSION_COOKIE_NAME='JSESSIONID'
}
$env:FG_BACKUP_DIR=Join-Path $StoreDirectory 'backups'
$env:PORT="$Port"
$env:BIND_ADDRESS='127.0.0.1'
$env:COOKIE_SECURE='false'
$url="http://127.0.0.1:$Port"
function Get-FraudGuardReadiness {try {return Invoke-RestMethod -UseBasicParsing "$url/api/ready" -TimeoutSec 5} catch {return $null}}
function Test-FraudGuardLiveness {try {return (Invoke-RestMethod -UseBasicParsing "$url/api/live" -TimeoutSec 5).live} catch {return $false}}

# The launcher may have closed while its Java process was still starting.
# On a sharing violation, wait for that server or the lock to clear. Never open a second writer.
function Wait-FraudGuardLedger([string]$Path) {
 $timer = [Diagnostics.Stopwatch]::StartNew()
 $announced = $false
 while ($true) {
   try {
     $stream = [IO.File]::Open($Path,'Open','ReadWrite','None')
     $stream.Dispose()
     return
   } catch {
     $failure = $_.Exception.GetBaseException()
     if (($failure.HResult -band 65535) -notin 32,33) {
       throw "Cannot open ledger $Path for writing. $($failure.Message)"
     }
   }
   if (!$announced -and !$Quiet) {
     Write-Host "The ledger is in use. Waiting for the existing FraudGuard server at $url..."
     $announced = $true
   }
   $status = Get-FraudGuardReadiness
   if ($status.ready -and $status.databaseWritable) {return $status}
   if ($timer.Elapsed.TotalSeconds -ge 45) {
     throw "The ledger is still in use and $url is not ready. Check .local/server-$Port.log. The ledger was left in place."
   }
   Start-Sleep -Milliseconds 500
 }
}

function Get-ListenerProcessId {
 $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
   Where-Object { $_.LocalAddress -in '127.0.0.1','0.0.0.0','::','::1' } |
   Select-Object -ExpandProperty OwningProcess -Unique)
 if ($listeners.Count -eq 1) {return $listeners[0]}
}

function Test-PackagedBuildChanged($readiness, $process) {
 return (!$readiness.demo -or
   ($process -and (Get-Item -LiteralPath $jar).LastWriteTimeUtc -gt $process.StartTime.ToUniversalTime()))
}

function Stop-EarlierFraudGuard {
 $listenerId = Get-ListenerProcessId
 if (!$listenerId) {throw "Could not identify the owner of port $Port. No process was stopped."}
 $listener = Get-CimInstance Win32_Process -Filter "ProcessId = $listenerId" -ErrorAction SilentlyContinue
 if (!$listener -or !$listener.CommandLine) {throw "Could not verify the process on port $Port. No process was stopped."}
 $jarArgument = [regex]::Match($listener.CommandLine, '(?i)(?:^|\s)-jar\s+(?:"([^"\r\n]+)"|([^\s"]+))(?=\s|$)')
 $listenerJar = ($jarArgument.Groups[1].Value + $jarArgument.Groups[2].Value).Replace('\','/')
 $knownJars=$jarNames + @($jarNames | ForEach-Object {(Join-Path $PSScriptRoot $_).Replace('\','/')})
 if ($listener.Name -notin 'java.exe','javaw.exe' -or $listenerJar -notin $knownJars) {
   throw "The listener on port $Port is not a verified FraudGuard Java process. No process was stopped."
 }
 $oldProcess = Get-Process -Id $listenerId
 $current = Get-FraudGuardReadiness
 if ((Get-ListenerProcessId) -ne $listenerId -or !$current.ready -or !(Test-PackagedBuildChanged $current $oldProcess)) {
   throw "The listener on port $Port changed during verification. Reopen the launcher."
 }
 Write-Host "Stopping earlier FraudGuard server (process $listenerId)."
 $oldProcess.Kill()
 if (!$oldProcess.WaitForExit(10000)) {throw 'The earlier FraudGuard process did not exit.'}
}

$running = Get-FraudGuardReadiness
if ($running.ready -and ([bool]$running.localDemoLogin -ne [bool]$LocalDemoLogin)) {throw "A different login mode is running on port $Port. Close that server or choose another port."}
if ($running.ready) {
 $listenerId=Get-ListenerProcessId
 $runningProcess=if ($listenerId) {Get-Process -Id $listenerId -ErrorAction SilentlyContinue}
 if (Test-PackagedBuildChanged $running $runningProcess) {
   Stop-EarlierFraudGuard
   $running = Get-FraudGuardReadiness
 }
}
$proc=$null
if (!$running.ready) {
 if(Test-FraudGuardLiveness){throw "FraudGuard is running but database writes are unavailable. Review its server log before restarting."}
 if (!$DatabaseUrl) {
   $store=[IO.Directory]::CreateDirectory($StoreDirectory).FullName
   $db=Join-Path $store 'fraudguard'
   # Avoid sync conflicts and read-only reopens on OneDrive. Import only a closed ledger.
   if (!$NoImport -and !(Test-Path -LiteralPath "$db.mv.db")) {
     $source=Get-Item -LiteralPath './data/fraudguard.mv.db','./data/fraudguard-live.mv.db' -ErrorAction SilentlyContinue |
       Sort-Object LastWriteTime -Descending | Select-Object -First 1
     if ($source) {
       $inputFile=[IO.File]::Open($source.FullName,'Open','Read','None')
       $tmp=Join-Path $store ([guid]::NewGuid().ToString('N')+'.tmp')
       try {
         $outputFile=[IO.File]::Open($tmp,'CreateNew','Write','None')
         try { $inputFile.CopyTo($outputFile); $outputFile.Flush($true) } finally { $outputFile.Dispose() }
         [IO.File]::Move($tmp,"$db.mv.db")
       } finally { $inputFile.Dispose() }
       Write-Host "Imported a copy of $($source.Name). Original preserved."
     }
   }
   $probe=Join-Path $store ([guid]::NewGuid().ToString('N')+'.probe')
 try {
   $handle=[IO.File]::Open($probe,'CreateNew','Write','None')
   try {$handle.WriteByte(1);$handle.Flush($true)} finally {$handle.Dispose()}
 } catch {throw "Ledger directory is not writable: $store"} finally {if(Test-Path -LiteralPath $probe){Remove-Item -LiteralPath $probe}}
 if(Test-Path -LiteralPath "$db.mv.db") {
   $running = Wait-FraudGuardLedger "$db.mv.db"
   if (!$running.ready) {
     & $java -jar $jar --check-storage "$db.mv.db"
     if($LASTEXITCODE){throw "H2 cannot verify writes to the existing ledger: $db.mv.db. The file was preserved."}
   }
 }
 $DatabaseUrl="jdbc:h2:file:$db;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;ACCESS_MODE_DATA=rw;WRITE_DELAY=0"
 }
}
if (!$running.ready) {
 if (!$Quiet) {Write-Host "Starting FraudGuard at $url. Keep this window open while the ledger loads..."}
 $env:DATABASE_URL=$DatabaseUrl
 $proc=Start-Process $java -ArgumentList '-jar',('"' + $jar + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput "$local/server-$Port.log" -RedirectStandardError "$local/error-$Port.log"
 for ($i=0;$i -lt 90;$i++) {
   if ($proc.HasExited) {throw "Startup failed. Review .local/server-$Port.log and .local/error-$Port.log."}
   $running=Get-FraudGuardReadiness
   if ($running.ready -and ([bool]$running.localDemoLogin -ne [bool]$LocalDemoLogin)) {throw "A different login mode is running on port $Port. Close that server or choose another port."}
   if ($running.ready) {break}
   Start-Sleep -Seconds 1
 }
}
if (!$running.ready -or !$running.demo) {
 if($proc -and !$proc.HasExited){$proc.Kill();$proc.WaitForExit()}
 throw "The local demo server did not become write-ready. Review .local/server-$Port.log for the SQLState or startup error."
}
if ([bool]$running.localDemoLogin -ne [bool]$LocalDemoLogin) {
 throw "A different login mode is running on port $Port. Close that server or choose another port."
}
} finally {
 if ($ownsGate) { $gate.ReleaseMutex() }
 $gate.Dispose()
}
if (!$Quiet) {
 if ($LocalDemoLogin) { Write-Host "Local demo only - username, password and authenticator code are all admin" }
 else { Write-Host "Local sign-in: admin / $env:FG_ADMIN_PASSWORD" }
 Write-Host $url
 if (!$LocalDemoLogin) {
   Write-Host "Analyst: analyst / $env:FG_ANALYST_PASSWORD"
   Write-Host "Reviewer: reviewer / $env:FG_REVIEWER_PASSWORD"
 }
}
Write-Host "FraudGuard is ready at $url"
if ($PassThru -and $proc) { $proc }
if (!$NoBrowser){Start-Process $url}



if ($KeepAlive -and $proc) { $proc.WaitForExit() }
