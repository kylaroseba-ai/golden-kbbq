# Removes the GKB Bridge from this laptop (run PowerShell "as Administrator").
$ErrorActionPreference = 'Continue'
Stop-ScheduledTask -TaskName 'GKB Bridge' -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName 'GKB Bridge' -Confirm:$false -ErrorAction SilentlyContinue
Get-Process pythonw -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'C:\GKBBridge\*' } | Stop-Process -Force
$a = Read-Host 'Also delete C:\GKBBridge (settings, Bridge key and logs)? (y/n) [n]'
if ($a -eq 'y') { Remove-Item -Recurse -Force 'C:\GKBBridge' }
Write-Host 'GKB Bridge removed. Revoke it in the app: Setup -> Devices.'
