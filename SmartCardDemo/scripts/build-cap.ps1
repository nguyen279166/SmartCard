# Compiles the applet and converts it to deliverables\SmartCardDemo\javacard\SmartCardDemo.cap,
# using the same converter config Eclipse uses, with its relative paths made absolute.
param(
    [string]$JavaHome,
    [string]$ToolsHome
)

$ErrorActionPreference = 'Stop'
$demo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $demo '..\SmartCardBackend\scripts\java-card-environment.ps1')
$JavaHome = Resolve-JavaHome $JavaHome
$ToolsHome = Resolve-ToolsHome $ToolsHome
$env:JAVA_HOME = $JavaHome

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
