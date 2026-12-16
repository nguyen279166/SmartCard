# Shared lookup of the JDK and Java Card SDK folders. Dot-source it from the other scripts.

function Find-FirstExisting([string[]]$Candidates, [string]$Marker) {
    foreach ($candidate in $Candidates) {
        if ($candidate -and (Test-Path (Join-Path $candidate $Marker))) { return (Resolve-Path $candidate).Path }
    }
    return $null
}

function Resolve-JavaHome([string]$Preferred) {
    $candidates = @($Preferred, $env:JAVA_HOME)
    if ($env:JAVA_BIN) { $candidates += (Split-Path (Split-Path $env:JAVA_BIN)) }
    $candidates += Get-ChildItem 'C:\Program Files\Eclipse Adoptium', 'C:\Program Files\Java' -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object FullName
    $candidates += Get-ChildItem "$HOME\.p2\pool\plugins" -Directory -Filter 'org.eclipse.justj.openjdk.hotspot.jre.full.win32.*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'jre' }
    $javaHome = Find-FirstExisting $candidates 'bin\javac.exe'
    if (-not $javaHome) { throw 'JDK 17+ not found. Install one or pass -JavaHome / set JAVA_HOME.' }
    return $javaHome
}

function Resolve-SimulatorHome([string]$Preferred) {
    $candidates = @($Preferred, $env:JC_HOME_SIMULATOR, 'C:\JavaCard\simulator')
    $candidates += Get-ChildItem 'C:\JavaCard' -Directory -Filter 'jcdk-sim-*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object FullName
    $simulatorHome = Find-FirstExisting $candidates 'runtime\bin\jcsw.exe'
    if (-not $simulatorHome) { throw 'Java Card Simulator not found. Pass -SimulatorHome or set JC_HOME_SIMULATOR.' }
    return $simulatorHome
}

function Resolve-ToolsHome([string]$Preferred) {
    $candidates = @($Preferred, $env:JC_HOME_TOOLS, 'C:\JavaCard\tools')
    $candidates += Get-ChildItem 'C:\JavaCard' -Directory -Filter 'jcdk-tools-*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object FullName
    $toolsHome = Find-FirstExisting $candidates 'lib\tools.jar'
    if (-not $toolsHome) { throw 'Java Card Development Kit Tools not found. Pass -ToolsHome or set JC_HOME_TOOLS.' }
    return $toolsHome
}

function Build-LabCardClient([string]$JavaHome, [string]$SimulatorHome, [string]$Workspace) {
    $client = Join-Path $Workspace 'SmartCardClient'
    $classes = Join-Path $client 'target\classes'
    $jars = "$(Join-Path $SimulatorHome 'client\AMService\amservice.jar');$(Join-Path $SimulatorHome 'client\COMService\socketprovider.jar')"
    New-Item -ItemType Directory -Force -Path $classes | Out-Null
    & (Join-Path $JavaHome 'bin\javac.exe') --release 17 -encoding UTF-8 -cp $jars -d $classes `
        (Join-Path $client 'src\vn\lab\smartcard\LabCardClient.java')
    if ($LASTEXITCODE -ne 0) { throw 'Could not build the Java bridge (SmartCardClient).' }
    return "$classes;$jars"
}
