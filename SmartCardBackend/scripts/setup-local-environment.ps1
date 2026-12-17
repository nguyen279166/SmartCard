# One-time local setup: builds the CAP, the Java bridge and the backend, and writes .env.
# Safe to rerun: it rebuilds artifacts and keeps an existing .env untouched.
param(
    [string]$JavaHome,
    [string]$SimulatorHome,
    [string]$ToolsHome
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-card-environment.ps1')
$backend = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$workspace = Split-Path $backend
$JavaHome = Resolve-JavaHome $JavaHome
$SimulatorHome = Resolve-SimulatorHome $SimulatorHome
$ToolsHome = Resolve-ToolsHome $ToolsHome
$env:JAVA_HOME = $JavaHome
Write-Host "JDK       : $JavaHome"
Write-Host "Simulator : $SimulatorHome"
Write-Host "Tools     : $ToolsHome"

$node = (& node -p 'process.versions.node' 2>$null)
if (-not $node -or [version]$node -lt [version]'22.13.0') { throw "Node.js 22.13+ is required (found: $node)." }

# 1. Applet -> CAP.
Write-Host "`n== Build CAP (SmartCardDemo) =="
& (Join-Path $workspace 'SmartCardDemo\scripts\build-cap.ps1') -JavaHome $JavaHome -ToolsHome $ToolsHome

# 2. Java bridge used by the backend.
Write-Host "`n== Build Java bridge (SmartCardClient) =="
Build-LabCardClient $JavaHome $SimulatorHome $workspace | Out-Null

# 3. Backend.
Write-Host "`n== Install and build backend =="
Push-Location $backend
try {
    npm ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
} finally { Pop-Location }

# 4. .env with this machine's paths and a fresh admin password (never overwrites an existing file).
$envFile = Join-Path $backend '.env'
if (Test-Path $envFile) {
    Write-Host "`n.env already exists, left unchanged: $envFile"
} else {
    $bytes = New-Object byte[] 18
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $password = [Convert]::ToBase64String($bytes) -replace '[+/=]', 'x'
    # WriteAllLines writes UTF-8 without a BOM, which dotenv would otherwise glue onto the first key.
    [IO.File]::WriteAllLines($envFile, [string[]]@(
        "CARD_ADMIN_PASSWORD=`"$password`""
        "CARD_SIMULATOR_PORTS=9025,9026"
        "JAVA_BIN=`"$(Join-Path $JavaHome 'bin\java.exe')`""
        "JC_HOME_SIMULATOR=`"$SimulatorHome`""
    ))
    Write-Host "`nCreated $envFile (admin password is CARD_ADMIN_PASSWORD inside it)."
}

Write-Host "`nSetup done. Next:"
Write-Host "  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-simulator-slot.ps1 -Port 9025"
Write-Host "  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-simulator-slot.ps1 -Port 9026   (optional 2nd card)"
Write-Host "  npm start   ->  http://localhost:3456"
