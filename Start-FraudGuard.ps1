param([int]$Port=8096,[switch]$NoBrowser,[switch]$Quiet,[string]$DatabaseUrl,[switch]$KeepAlive,
      [string]$StoreDirectory=(Join-Path $env:LOCALAPPDATA 'FraudGuard'),[switch]$PassThru)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$jarNames=@('backend/target/fraudguard-1.0.0.jar','backend/target/fraudguard-desktop.jar')
$jar=(Get-Item -LiteralPath $jarNames -ErrorAction SilentlyContinue |
 Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).FullName
if (!$jar) {throw 'Build the application first using the instructions in README.md.'}
$javaChoices=@()
if ($env:JAVA_HOME) {$javaChoices+=Join-Path $env:JAVA_HOME 'bin/java.exe'}
$javaChoices+=@(Get-ChildItem "$env:ProgramFiles/Eclipse Adoptium","$env:ProgramFiles/Java" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {Join-Path $_.FullName 'bin/java.exe'})
$javaChoices+=(Get-Command java -ErrorAction SilentlyContinue).Source
$java=$javaChoices | Where-Object {$_ -and (Test-Path -LiteralPath $_) -and (Get-Item $_).VersionInfo.ProductMajorPart -ge 21} | Select-Object -First 1
if (!$java){throw 'Install a Java 21 or newer runtime, then reopen this launcher.'}
$local=Join-Path $PSScriptRoot '.local'
[void][IO.Directory]::CreateDirectory($local)
foreach ($role in 'analyst','reviewer') {
 $file=Join-Path $local "$role.cred"
 if (!(Test-Path -LiteralPath $file)) {
   $secret=[Guid]::NewGuid().ToString('N')
   ConvertTo-SecureString $secret -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $file
 }
 $secured=Get-Content -LiteralPath $file | ConvertTo-SecureString
 $password=[System.Net.NetworkCredential]::new('', $secured).Password
 [Environment]::SetEnvironmentVariable("FG_$($role.ToUpper())_PASSWORD",$password,'Process')
}
$env:FG_LOCAL_DEMO_LOGIN='true'
$env:FG_ADMIN_PASSWORD='admin'
$env:PORT="$Port"
$env:BIND_ADDRESS='127.0.0.1'
$env:COOKIE_SECURE='false'
$url="http://127.0.0.1:$Port"
function Get-FraudGuardReadiness {try {return Invoke-RestMethod "$url/api/ready" -TimeoutSec 2} catch {return $null}}

function Get-ListenerProcessId {
 $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
   Where-Object { $_.LocalAddress -in '127.0.0.1','0.0.0.0','::','::1' } |
   Select-Object -ExpandProperty OwningProcess -Unique)
 if ($listeners.Count -eq 1) {return $listeners[0]}
}

function Test-PackagedBuildChanged($readiness, $process) {
 return (!$readiness.localDemoLogin -or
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
 if (!$DatabaseUrl) {
   $store=[IO.Directory]::CreateDirectory($StoreDirectory).FullName
   $db=Join-Path $store 'fraudguard'
   # Avoid sync conflicts and read-only reopens on OneDrive. Import only a closed ledger.
   if (!(Test-Path -LiteralPath "$db.mv.db")) {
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
   $DatabaseUrl="jdbc:h2:file:$db;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;WRITE_DELAY=0"
 }
 $env:DATABASE_URL=$DatabaseUrl
 $proc=Start-Process $java -ArgumentList '-jar',('"' + $jar + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput "$local/server.log" -RedirectStandardError "$local/error.log"
 for ($i=0;$i -lt 90;$i++) {
   if ($proc.HasExited) {throw 'Startup failed. Review .local/server.log and .local/error.log.'}
   $running=Get-FraudGuardReadiness
   if ($running.ready) {break}
   Start-Sleep -Seconds 1
 }
}
if (!$running.ready -or !$running.localDemoLogin) {throw 'The local demo server did not start. Review .local/server.log.'}
if (!$Quiet) {Write-Host 'Local sign-in: admin / admin'}
Write-Host "FraudGuard is ready at $url"
if ($PassThru -and $proc) { $proc }
if (!$NoBrowser){Start-Process $url}



if ($KeepAlive -and $proc) { $proc.WaitForExit() }


