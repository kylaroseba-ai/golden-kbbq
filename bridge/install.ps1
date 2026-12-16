# GKB Bridge installer - run on the Taft laptop in PowerShell "as Administrator":
#   Set-ExecutionPolicy -Scope Process Bypass; .\install.ps1
# Installs to C:\GKBBridge, asks for the Bridge key, printer and time clock details, and starts the Bridge
# automatically whenever the laptop is on. Safe to run again (it keeps nothing it doesn't need and asks again).
$ErrorActionPreference = 'Stop'
$Home_ = 'C:\GKBBridge'
$Task = 'GKB Bridge'

function Ask($q, $default) { $a = Read-Host "$q [$default]"; if ([string]::IsNullOrWhiteSpace($a)) { $default } else { $a.Trim() } }

if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Please open PowerShell with "Run as administrator" and run this again.' -ForegroundColor Red; exit 1
}

# 1. Python (the "py" launcher from python.org, or python.exe on the PATH - not the Microsoft Store shortcut)
$hasPy = [bool](Get-Command py -ErrorAction SilentlyContinue)
$pyCmd = Get-Command python -ErrorAction SilentlyContinue
$hasPython = [bool]$pyCmd -and ($pyCmd.Source -notlike '*WindowsApps*')
if (-not $hasPy -and -not $hasPython) {
  Write-Host 'Python is not installed. Install Python 3.12 from https://www.python.org/downloads/windows/ (tick "Add python.exe to PATH"), then run this again.' -ForegroundColor Red
  exit 1
}

# 2. Files and libraries
New-Item -ItemType Directory -Force -Path $Home_ | Out-Null
Copy-Item -Force "$PSScriptRoot\gkb_bridge.py", "$PSScriptRoot\requirements.txt" $Home_
if (-not (Test-Path "$Home_\venv\Scripts\python.exe")) {
  Write-Host 'Setting up Python for the Bridge (about 20 seconds)...'
  # explicit calls: Windows PowerShell 5.1 can drop splatted arguments, which opened a bare Python prompt (Dec 10)
  if ($hasPy) { & py -3 -m venv "$Home_\venv" } else { & python -m venv "$Home_\venv" }
  if (-not (Test-Path "$Home_\venv\Scripts\python.exe")) {
    Write-Host "Could not set up Python in $Home_\venv. Run this, then run the installer again:" -ForegroundColor Red
    Write-Host "  py -3 -m venv $Home_\venv"
    exit 1
  }
}
& "$Home_\venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
& "$Home_\venv\Scripts\python.exe" -m pip install --quiet -r "$Home_\requirements.txt"

# 3. Settings
Write-Host "`nPaste the Bridge key from the app (Setup -> Bridge -> Create Bridge key):" -ForegroundColor Cyan
$key = Read-Host 'Bridge key'
if ($key.Trim().Length -lt 40) { Write-Host 'That does not look like a Bridge key.' -ForegroundColor Red; exit 1 }
$pHost = Ask 'Receipt printer IP' '192.168.1.102'
$pPort = Ask 'Receipt printer port' '9100'
$pin   = Ask 'Cash drawer pin (2 or 5)' '2'
$zHost = Ask 'ZKTeco IP (leave as-is if unsure; blank = no time clock)' '192.168.1.17'
$zPort = Ask 'ZKTeco port' '4370'
$ck    = Read-Host 'ZKTeco Comm Key (numbers only; 0 if none)' -AsSecureString
$ckTxt = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($ck))
if ([string]::IsNullOrWhiteSpace($ckTxt)) { $ckTxt = '0' }
@"
[system]
bridge_key = $($key.Trim())

[printer]
host = $pHost
port = $pPort
drawer_pin = $pin
; on = print receipts and open the drawer; off = paused (time-clock scans still come in)
printing = on

[zkteco]
host = $zHost
port = $zPort
comm_key = $ckTxt

[timing]
print_every_s = 2
scan_every_s = 300
"@ | Set-Content -Encoding ASCII "$Home_\config.ini"
# only administrators and the system can read the settings (they hold the Bridge key and the Comm Key)
icacls "$Home_\config.ini" /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' | Out-Null

# 4. Quick checks
$env:GKB_BRIDGE_HOME = $Home_
if ((Ask 'Print a test slip now? (y/n)' 'y') -eq 'y') { & "$Home_\venv\Scripts\python.exe" "$Home_\gkb_bridge.py" --test-print }
if ($zHost -and (Ask 'Read the time clock now? (y/n)' 'y') -eq 'y') { & "$Home_\venv\Scripts\python.exe" "$Home_\gkb_bridge.py" --test-zk }

# 5. Start with Windows, restart if it stops
$action = New-ScheduledTaskAction -Execute "$Home_\venv\Scripts\pythonw.exe" -Argument "`"$Home_\gkb_bridge.py`"" -WorkingDirectory $Home_
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
Unregister-ScheduledTask -TaskName $Task -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $Task -Action $action -Trigger $trigger -Settings $settings -Principal $principal | Out-Null
[Environment]::SetEnvironmentVariable('GKB_BRIDGE_HOME', $Home_, 'Machine')

# 6. Keep the laptop awake while plugged in (the Bridge stops when it sleeps)
if ((Ask 'Keep the laptop awake when plugged in (never sleep, closing the lid does nothing)? (y/n)' 'y') -eq 'y') {
  powercfg /change standby-timeout-ac 0
  powercfg /change hibernate-timeout-ac 0
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS PBUTTONACTION 3
  powercfg /setactive SCHEME_CURRENT
  Write-Host 'Plugged in: never sleeps; closing the lid does nothing; the power button shuts down.'
}

Start-ScheduledTask -TaskName $Task
Write-Host "`nGKB Bridge is running. Check Setup -> Bridge in the app: it should say Online within a minute." -ForegroundColor Green
Write-Host "Log: $Home_\logs\bridge.log"
