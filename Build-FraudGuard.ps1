$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
& npm.cmd ci --prefix frontend
if ($LASTEXITCODE) { throw 'Frontend dependency installation failed.' }
& npm.cmd run build --prefix frontend
if ($LASTEXITCODE) { throw 'Frontend build failed.' }
& mvn.cmd -f backend/pom.xml clean process-resources
if ($LASTEXITCODE) { throw 'Backend preparation failed.' }
Copy-Item -LiteralPath frontend/dist -Destination backend/target/classes/static -Recurse
& mvn.cmd -f backend/pom.xml verify
if ($LASTEXITCODE) { throw 'Backend build failed.' }
