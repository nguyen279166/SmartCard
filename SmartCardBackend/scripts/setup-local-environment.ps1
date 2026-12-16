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

# 1. Applet -> CAP. Same converter config Eclipse uses, with paths made absolute.
Write-Host "`n== Build CAP (SmartCardDemo) =="
$demo = Join-Path $workspace 'SmartCardDemo'
$bin = Join-Path $demo 'bin'
$deliverables = Join-Path $demo 'deliverables'
Remove-Item -Recurse -Force $bin, $deliverables -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $bin, (Join-Path $deliverables 'SmartCardDemo') | Out-Null
$api = "$(Join-Path $ToolsHome 'lib\api_classic-3.1.0.jar');$(Join-Path $ToolsHome 'lib\api_classic_annotations-3.1.0.jar')"
$sources = Get-ChildItem (Join-Path $demo 'src') -Recurse -Filter *.java | ForEach-Object FullName
& (Join-Path $JavaHome 'bin\javac.exe') -g --release 8 -Xlint:-options -nowarn -encoding UTF-8 -cp $api -d $bin @sources
if ($LASTEXITCODE -ne 0) { throw 'Applet compilation failed.' }

$config = Get-Content (Join-Path $demo 'configurations\SmartCardDemo.json') -Raw | ConvertFrom-Json
$config.inputConfig.outputDir = $deliverables
foreach ($package in $config.inputConfig.inputPackages) {
    $package.outputDir = Join-Path $deliverables 'SmartCardDemo'
    $package.baseDir = $bin
}
$configFile = Join-Path ([IO.Path]::GetTempPath()) 'smartcarddemo-converter.json'
$config | ConvertTo-Json -Depth 10 -Compress | Set-Content -Encoding ascii $configFile
& (Join-Path $ToolsHome 'bin\converter.bat') -config $configFile
$converterExit = $LASTEXITCODE
Remove-Item $configFile -ErrorAction SilentlyContinue
$cap = Join-Path $deliverables 'SmartCardDemo\javacard\SmartCardDemo.cap'
if ($converterExit -ne 0 -or -not (Test-Path $cap)) { throw 'CAP conversion failed.' }
Write-Host "CAP: $cap"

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
