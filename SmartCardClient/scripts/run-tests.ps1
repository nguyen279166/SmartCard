# Compiles the card service and runs its tests. Integration tests start their own throwaway
# simulator (no EEPROM file) so they never touch the real card image.
param(
    [string]$JavaHome,
    [string]$SimulatorHome,
    [int]$Port = 9031,
    [switch]$UnitOnly
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $root '..\SmartCardBackend\scripts\java-card-environment.ps1')
$JavaHome = Resolve-JavaHome $JavaHome
$SimulatorHome = Resolve-SimulatorHome $SimulatorHome
$sdk = "$(Join-Path $SimulatorHome 'client\AMService\amservice.jar');$(Join-Path $SimulatorHome 'client\COMService\socketprovider.jar')"
$classes = Join-Path $root 'target\classes'
$testClasses = Join-Path $root 'target\test-classes'
Remove-Item -Recurse -Force $classes, $testClasses -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $classes, $testClasses | Out-Null

$javac = Join-Path $JavaHome 'bin\javac.exe'
$java = Join-Path $JavaHome 'bin\java.exe'
& $javac --release 17 -encoding UTF-8 -cp $sdk -d $classes @(Get-ChildItem (Join-Path $root 'src') -Recurse -Filter *.java | ForEach-Object FullName)
if ($LASTEXITCODE -ne 0) { throw 'Service compilation failed.' }
& $javac --release 17 -encoding UTF-8 -cp "$classes;$sdk" -d $testClasses @(Get-ChildItem (Join-Path $root 'test') -Recurse -Filter *.java | ForEach-Object FullName)
if ($LASTEXITCODE -ne 0) { throw 'Test compilation failed.' }
$classpath = "$classes;$testClasses;$sdk"

$failed = 0
foreach ($unit in Get-ChildItem $testClasses -Recurse -Filter '*UnitTest.class') {
    $name = $unit.FullName.Substring($testClasses.Length + 1).Replace('\', '.').Replace('.class', '')
    & $java -cp $classpath $name
    if ($LASTEXITCODE -ne 0) { $failed++ }
}
if ($UnitOnly) { exit $failed }

$cap = Join-Path $root '..\SmartCardDemo\deliverables\SmartCardDemo\javacard\SmartCardDemo.cap'
if (-not (Test-Path $cap)) { throw "CAP missing: $cap (build it first)." }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw "Port $Port is busy." }
$simulator = Start-Process -FilePath (Join-Path $SimulatorHome 'runtime\bin\jcsw.exe') -ArgumentList '-enable-preview', "-p=$Port" -PassThru -WindowStyle Hidden
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        if ($simulator.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw "Simulator did not open port $Port." }
        Start-Sleep -Milliseconds 200
    }
    $env:SIMULATOR_PORT = "$Port"
    $env:LABCARD_CAP_PATH = (Resolve-Path $cap).Path
    $env:LABCARD_CLIENT_PROPERTIES = Join-Path $SimulatorHome 'samples\client.config.properties'
    foreach ($integration in Get-ChildItem $testClasses -Recurse -Filter '*IntegrationTest.class') {
        $name = $integration.FullName.Substring($testClasses.Length + 1).Replace('\', '.').Replace('.class', '')
        & $java -cp $classpath $name
        if ($LASTEXITCODE -ne 0) { $failed++ }
    }
} finally {
    Stop-Process -Id $simulator.Id -Confirm:$false -ErrorAction SilentlyContinue
}
exit $failed
