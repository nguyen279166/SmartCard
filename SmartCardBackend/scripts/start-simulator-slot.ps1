param(
    [ValidateRange(1024, 65535)][int]$Port = 9025,
    [string]$SimulatorHome,
    [string]$JavaHome,
    [string]$ImageDirectory = (Join-Path $PSScriptRoot '..\data\simulators')
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'java-card-environment.ps1')
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$JavaHome = Resolve-JavaHome $JavaHome
$SimulatorHome = Resolve-SimulatorHome $SimulatorHome
$env:JC_HOME_SIMULATOR = $SimulatorHome

$cap = Join-Path $workspace 'SmartCardDemo\deliverables\SmartCardDemo\javacard\SmartCardDemo.cap'
if (-not (Test-Path $cap)) { throw "CAP file missing: $cap. Run scripts\setup-local-environment.ps1 first." }
$classpath = Build-LabCardClient $JavaHome $SimulatorHome $workspace
New-Item -ItemType Directory -Force -Path $ImageDirectory | Out-Null

$simulator = Join-Path $SimulatorHome 'runtime\bin\jcsw.exe'
$image = Join-Path (Resolve-Path $ImageDirectory).Path "card-$Port.eeprom"
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
    $running = Get-Process -Id $listener.OwningProcess
    if ($running.ProcessName -ne 'jcsw') { throw "Port $Port is already used by another application." }
} else {
    $options = @('-enable-preview', "-p=$Port", "-o=`"$image`"")
    if (Test-Path $image) { $options += "-i=`"$image`"" }
    $running = Start-Process -FilePath $simulator -ArgumentList $options -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        if ($running.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw "Simulator did not open port $Port." }
        Start-Sleep -Milliseconds 200
    }
}

# Installs the applet only when the slot has none; never uninstalls or resets an existing card.
& (Join-Path $JavaHome 'bin\java.exe') -cp $classpath vn.lab.smartcard.LabCardClient --install-if-missing $Port
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the card on port $Port. No cleanup or reset was attempted." }
Write-Host "Simulator slot $Port is ready. Use this port in LabCard."
