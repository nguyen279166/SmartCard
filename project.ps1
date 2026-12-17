# Runs the whole SmartCard stack: the Java Card simulator on Windows, everything else in Docker.
#   .\project.ps1 up | down | status | logs [service] | reset [-Yes]
# From Git Bash use ./project with the same arguments.
param(
    [Parameter(Position = 0)][ValidateSet('up', 'down', 'status', 'logs', 'reset', 'seed:student', 'seed:device', 'seed:all', 'help')][string]$Command = 'help',
    [Parameter(Position = 1)][string]$Service,
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$envFile = Join-Path $root '.env'
$imageFile = Join-Path $root 'data\simulator\card.eeprom'
. (Join-Path $root 'SmartCardDemo\scripts\java-card-environment.ps1')

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

function New-Secret([int]$Bytes) {
    $buffer = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function Read-EnvFile {
    $values = @{}
    if (Test-Path $envFile) {
        foreach ($line in Get-Content $envFile) {
            if ($line -match '^\s*([A-Z_][A-Z0-9_]*)=(.*)$') { $values[$Matches[1]] = $Matches[2] }
        }
    }
    return $values
}

# First run: writes .env with random secrets and this machine's SDK paths. Returns the admin
# password only when it was just created, so it is printed once.
function Initialize-EnvFile {
    if (Test-Path $envFile) { return $null }
    $simulator = Resolve-SimulatorHome $null
    $tools = Resolve-ToolsHome $null
    $adminPassword = (New-Secret 9)
    $lines = @(
        '# Created by ./project up. Keep it private: never commit it.',
        "JC_HOME_SIMULATOR=$simulator",
        "JC_HOME_TOOLS=$tools",
        'SIMULATOR_PORT=9025',
        'WEB_PORT=3456',
        "MYSQL_ROOT_PASSWORD=$(New-Secret 18)",
        "MYSQL_PASSWORD=$(New-Secret 18)",
        'ADMIN_USERNAME=admin',
        '# Used only to create the first admin, who must change it at first login.',
        "ADMIN_PASSWORD=$adminPassword",
        '# Per-card admin keys derive from this; changing it means re-issuing every card.',
        "CARD_MASTER_KEY=$(New-Secret 32)",
        "CARD_SERVICE_TOKEN=$(New-Secret 24)"
    )
    [IO.File]::WriteAllLines($envFile, $lines)
    Protect-Path $envFile
    return $adminPassword
}

# Only the current user may read the secrets and the card image, wherever the repo was cloned.
function Protect-Path([string]$Path) {
    # Inheritance flags are valid on folders only; on a file icacls drops the grant silently.
    $rights = if (Test-Path $Path -PathType Container) { '(OI)(CI)F' } else { 'F' }
    & icacls $Path /inheritance:r /grant:r "$($env:USERNAME):$rights" /grant:r "SYSTEM:$rights" *> $null
    $readable = $true
    try {
        if ($rights -eq 'F') { [IO.File]::OpenRead($Path).Dispose() } else { Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop | Out-Null }
    } catch { $readable = $false }
    if ($LASTEXITCODE -ne 0 -or -not $readable) {
        & icacls $Path /reset *> $null
        Write-Warning "Could not restrict access to $Path; it keeps the folder's permissions. Check them yourself."
    }
}

function Get-Listener([int]$Port) {
    return Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
}

function Start-Simulator([string]$SimulatorHome, [int]$Port) {
    $listener = Get-Listener $Port
    if ($listener) {
        $owner = Get-Process -Id $listener.OwningProcess
        if ($owner.ProcessName -ne 'jcsw') { throw "Port $Port is used by $($owner.ProcessName). Free it or set SIMULATOR_PORT in .env." }
        Write-Step "Simulator already running on port $Port"
        return
    }
    $imageDirectory = Split-Path $imageFile
    if (-not (Test-Path $imageDirectory)) {
        New-Item -ItemType Directory -Force -Path $imageDirectory | Out-Null
        Protect-Path $imageDirectory
    }
    # The simulator writes its EEPROM image after every change, so cards survive restarts.
    $options = @('-enable-preview', "-p=$Port", "-o=`"$imageFile`"")
    if (Test-Path $imageFile) { $options += "-i=`"$imageFile`"" }
    $process = Start-Process -FilePath (Join-Path $SimulatorHome 'runtime\bin\jcsw.exe') -ArgumentList $options -PassThru -WindowStyle Hidden
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    while (-not (Get-Listener $Port)) {
        if ($process.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw "The simulator did not open port $Port." }
        Start-Sleep -Milliseconds 250
    }
    Write-Step "Simulator started on port $Port (cards saved in data\simulator\card.eeprom)"
    # jcsw has no bind-address option and listens on every interface.
    Write-Warning "The simulator accepts connections on port $Port from any network. Docker reaches it through 127.0.0.1, so you can block jcsw.exe for all network traffic: see README (Firewall)."
}

function Stop-Simulator([int]$Port) {
    $listener = Get-Listener $Port
    if ($listener) {
        $owner = Get-Process -Id $listener.OwningProcess
        if ($owner.ProcessName -eq 'jcsw') {
            Stop-Process -Id $owner.Id -Confirm:$false
            Wait-Process -Id $owner.Id -Timeout 15 -ErrorAction SilentlyContinue
            Write-Step "Simulator on port $Port stopped"
        }
    }
}

function Invoke-Compose {
    & docker compose --project-directory $root -f (Join-Path $root 'docker-compose.yml') @args
    if ($LASTEXITCODE -ne 0) { throw "docker compose $($args -join ' ') failed (exit $LASTEXITCODE)." }
}

function Wait-Healthy([int]$WebPort) {
    $deadline = [DateTime]::UtcNow.AddMinutes(4)
    $url = "http://127.0.0.1:$WebPort/api/health"
    while ([DateTime]::UtcNow -lt $deadline) {
        try {
            $health = Invoke-RestMethod -Uri $url -TimeoutSec 5
            if ($health.ok -and $health.cardService) { return }
        } catch { }
        Start-Sleep -Seconds 2
    }
    throw "The stack did not become healthy at $url. See: ./project logs card-service. If it cannot reach the simulator, Windows Firewall may be blocking jcsw.exe from Docker (see README, Firewall)."
}

# Loads SmartCardBackend/seed/<kind>.json into the running database. The file is copied in at run
# time, so editing it needs no image rebuild. Rows that already exist are left unchanged.
function Invoke-Seed([string]$Kind) {
    $file = Join-Path $root "SmartCardBackend\seed\$Kind.json"
    if (-not (Test-Path $file)) { throw "Seed file not found: $file" }
    $running = & docker compose --project-directory $root -f (Join-Path $root 'docker-compose.yml') ps --status running --services 2>$null
    if (-not ($running -contains 'backend')) { throw 'The backend is not running. Start it with ./project up, then seed.' }
    $target = "/tmp/seed-$Kind.json"
    Write-Step "Seeding $Kind from SmartCardBackend\seed\$Kind.json"
    Invoke-Compose cp $file "backend:$target"
    try {
        Invoke-Compose exec -T backend node dist/seed/seed-cli.js $Kind $target
    } finally {
        & docker compose --project-directory $root -f (Join-Path $root 'docker-compose.yml') exec -T -u root backend rm -f $target 2>$null | Out-Null
    }
}

function Get-Port([hashtable]$Values, [string]$Name, [int]$Default) {
    if ($Values.ContainsKey($Name) -and $Values[$Name] -match '^\d+$') { return [int]$Values[$Name] }
    return $Default
}

switch ($Command) {
    'up' {
        if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker is not installed or not on PATH.' }
        # Through cmd so that Docker's stderr cannot turn into a PowerShell error before our message.
        & cmd /c "docker info >nul 2>&1"
        if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop and try again.' }
        $newPassword = Initialize-EnvFile
        $values = Read-EnvFile
        $simPort = Get-Port $values 'SIMULATOR_PORT' 9025
        $webPort = Get-Port $values 'WEB_PORT' 3456
        $web = Get-Listener $webPort
        if ($web -and (Get-Process -Id $web.OwningProcess).ProcessName -notmatch 'docker|wslrelay|com.docker') {
            throw "Port $webPort is already in use. Free it or set WEB_PORT in .env."
        }
        Start-Simulator (Resolve-SimulatorHome $values['JC_HOME_SIMULATOR']) $simPort
        Write-Step 'Building and starting containers (the first run downloads images and takes a few minutes)'
        Invoke-Compose up -d --build
        Write-Step 'Waiting for the API and the card service'
        Wait-Healthy $webPort
        Write-Host ''
        Write-Host "SmartCard is running at http://localhost:$webPort" -ForegroundColor Green
        if (-not $values['SMTP_HOST']) { Write-Host "Card mails (Mailpit inbox): http://localhost:$(Get-Port $values 'MAIL_UI_PORT' 8025)" }
        Write-Host "Admin login: $($values['ADMIN_USERNAME'])"
        if ($newPassword) {
            Write-Host "First admin password (shown once, change it at first login): $newPassword" -ForegroundColor Yellow
        } else {
            Write-Host 'Admin password: the one you set at first login (the initial one is ADMIN_PASSWORD in .env).'
        }
    }
    'down' {
        Invoke-Compose down
        Stop-Simulator (Get-Port (Read-EnvFile) 'SIMULATOR_PORT' 9025)
    }
    'status' {
        Invoke-Compose ps
        $simPort = Get-Port (Read-EnvFile) 'SIMULATOR_PORT' 9025
        if (Get-Listener $simPort) { Write-Host "Simulator: running on port $simPort" } else { Write-Host 'Simulator: stopped' }
        try {
            $health = Invoke-RestMethod -Uri "http://127.0.0.1:$(Get-Port (Read-EnvFile) 'WEB_PORT' 3456)/api/health" -TimeoutSec 5
            Write-Host "API: ok, card service reachable: $($health.cardService)"
        } catch { Write-Host 'API: not reachable' }
    }
    'logs' {
        if ($Service) { Invoke-Compose logs -f --tail 200 $Service } else { Invoke-Compose logs -f --tail 200 }
    }
    'reset' {
        if (-not $Yes) {
            $answer = Read-Host 'This deletes the database and every card on the simulator. Type RESET to continue'
            if ($answer -ne 'RESET') { Write-Host 'Nothing was deleted.'; return }
        }
        Invoke-Compose down -v
        Stop-Simulator (Get-Port (Read-EnvFile) 'SIMULATOR_PORT' 9025)
        if (Test-Path $imageFile) { Remove-Item $imageFile }
        Write-Step 'Database and simulator cards deleted. .env (secrets, admin seed) was kept; run ./project up.'
    }
    'seed:student' { Invoke-Seed 'students' }
    'seed:device' { Invoke-Seed 'devices' }
    'seed:all' {
        Invoke-Seed 'devices'
        Invoke-Seed 'students'
    }
    default {
        Write-Host 'Usage: ./project <command>'
        Write-Host '  up              start simulator + containers, wait until healthy'
        Write-Host '  down            stop containers and the simulator (data is kept)'
        Write-Host '  status          show containers, simulator and API health'
        Write-Host '  logs [service]  follow logs (mysql, cap-builder, card-service, backend, web)'
        Write-Host '  reset [-Yes]    delete the database and all simulator cards'
        Write-Host '  seed:student    add students from SmartCardBackend/seed/students.json (existing ones are kept)'
        Write-Host '  seed:device     add devices from SmartCardBackend/seed/devices.json (existing ones are kept)'
        Write-Host '  seed:all        seed:device then seed:student'
    }
}
