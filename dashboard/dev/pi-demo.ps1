# Shows the pretend printer on a Pi's FOH3D screen, to see the Pi working without a real printer.
#   1. python simulator.py
#   2. In another window:  powershell -ExecutionPolicy Bypass -File pi-demo.ps1 -Pi foh3d.local
# The Pi reaches the pretend printer through the SSH connection. Nothing is installed on the Pi.
param([string]$Pi = 'foh3d.local', [string]$User = 'foh3d')
$script = [IO.File]::ReadAllText("$PSScriptRoot\pi-demo.sh") -replace "`r", ''
$b = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script))
Write-Host "Enter the Pi's password each time it asks."
ssh -t -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -R 127.0.0.1:8899:127.0.0.1:8899 "$User@$Pi" "echo $b | base64 -d > /tmp/foh3d-demo.sh && sudo bash /tmp/foh3d-demo.sh"
