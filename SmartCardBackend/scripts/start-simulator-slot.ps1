param(
    [ValidateRange(9026, 65535)][int]$Port = 9026,
    [string]$SimulatorHome = 'C:\JavaCard\simulator',
    [string]$JavaHome = $env:JAVA_HOME,
    [string]$ImageDirectory = (Join-Path $PSScriptRoot '..\data\simulators')
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$client = Join-Path $workspace 'SmartCardClient'
$classes = Join-Path $client 'target\classes'
if ((-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome 'bin\javac.exe'))) -and $env:JAVA_BIN) {
    $JavaHome = Split-Path (Split-Path $env:JAVA_BIN)
}
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome 'bin\javac.exe'))) {
    $plugin = Get-ChildItem "$HOME\.p2\pool\plugins" -Directory -Filter 'org.eclipse.justj.openjdk.hotspot.jre.full.win32.*' -ErrorAction SilentlyContinue |
        Where-Object { Test-Path (Join-Path $_.FullName 'jre\bin\javac.exe') } |
        Sort-Object Name -Descending | Select-Object -First 1
    if ($plugin) { $JavaHome = Join-Path $plugin.FullName 'jre' }
}
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome 'bin\javac.exe'))) {
    throw 'Please provide a JDK with -JavaHome (or set JAVA_HOME).'
}

$simulator = Join-Path $SimulatorHome 'runtime\bin\jcsw.exe'
$amservice = Join-Path $SimulatorHome 'client\AMService\amservice.jar'
$provider = Join-Path $SimulatorHome 'client\COMService\socketprovider.jar'
$classpath = "$classes;$amservice;$provider"
$source = Join-Path $client 'src\vn\lab\smartcard\LabCardClient.java'
New-Item -ItemType Directory -Force -Path $classes, $ImageDirectory | Out-Null
& (Join-Path $JavaHome 'bin\javac.exe') --release 17 -encoding UTF-8 -cp "$amservice;$provider" -d $classes $source
if ($LASTEXITCODE -ne 0) { throw 'Could not build the Java bridge.' }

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

& (Join-Path $JavaHome 'bin\java.exe') -cp $classpath vn.lab.smartcard.LabCardClient --install-if-missing $Port
if ($LASTEXITCODE -ne 0) { throw "Could not prepare the card on port $Port. No cleanup or reset was attempted." }
Write-Host "Simulator slot $Port is ready. Use this port in LabCard."
