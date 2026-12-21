param([switch]$Offline)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
# Build the editable console without changing the recovered static snapshot.
$previousJavaHome = $env:JAVA_HOME
$jdk = Get-ChildItem "$env:ProgramFiles/Eclipse Adoptium","$env:ProgramFiles/Java" -Directory -ErrorAction SilentlyContinue |
    Where-Object { (Test-Path "$($_.FullName)/bin/javac.exe") -and (Get-Item "$($_.FullName)/bin/java.exe").VersionInfo.ProductMajorPart -ge 21 } |
    Sort-Object Name -Descending | Select-Object -First 1
if (!(Test-Path 'frontend/node_modules/.bin/vite.cmd')) {throw 'Run npm.cmd ci --prefix frontend first.'}
& npm.cmd run build --prefix frontend
if ($LASTEXITCODE) {throw 'Frontend build failed.'}
$options = @('-B','-f','backend/pom.xml')
if ($Offline) {
    Write-Host 'Offline desktop build only. Production startup is disabled with the cached JDBC driver.'
    $options += @('-o','-Dpostgresql.version=42.7.14')
}
try {
    if ($jdk) { $env:JAVA_HOME = $jdk.FullName }
    # Keep Maven 3's launcher on an installed LTS runtime when using JDK 24+.
    # Compile and test with the selected project JDK, just like the server.
    $projectJdk = $env:JAVA_HOME
    $toolArgs = @()
    if ($projectJdk -and (Test-Path "$projectJdk/bin/javac.exe") -and
        (Get-Item "$projectJdk/bin/java.exe").VersionInfo.ProductMajorPart -ge 24) {
        $launcher = Get-ChildItem "$env:ProgramFiles/Eclipse Adoptium","$env:ProgramFiles/Java" -Directory -ErrorAction SilentlyContinue |
            Where-Object { (Test-Path "$($_.FullName)/bin/java.exe") -and (Get-Item "$($_.FullName)/bin/java.exe").VersionInfo.ProductMajorPart -in 17,21 } |
            Sort-Object Name -Descending | Select-Object -First 1
        if ($launcher) {
            $env:JAVA_HOME = $launcher.FullName
            $toolArgs = @('-Dmaven.compiler.fork=true', "-Dmaven.compiler.executable=$projectJdk/bin/javac.exe", "-Djvm=$projectJdk/bin/java.exe")
        }
    }
    & mvn.cmd @toolArgs @options verify
} finally { $env:JAVA_HOME = $previousJavaHome }
if ($LASTEXITCODE -or !(Test-Path backend/target/desktop/fraudguard-1.0.0.jar)) {throw 'Package verification failed.'}
