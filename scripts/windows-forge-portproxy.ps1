#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Forward the WSL vEthernet address to Forge's Windows-loopback API.

.DESCRIPTION
  Forge stays bound to 127.0.0.1 (no --listen). This script listens only on the
  Windows-side WSL vEthernet address, so the LAN cannot reach it. The portproxy
  rule is persistent across Windows reboots. Rerun it if the WSL NAT address
  changes.

  Run this in an elevated Windows PowerShell:
    powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-forge-portproxy.ps1
#>
$ErrorActionPreference = 'Stop'
$port = 7860

$wslAddress = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.InterfaceAlias -like 'vEthernet (WSL*' } |
    Select-Object -First 1

if (-not $wslAddress) {
    throw 'Could not find the WSL vEthernet IPv4 address. Start WSL first.'
}

$listenAddress = $wslAddress.IPAddress
Write-Host "WSL host address: $listenAddress"

# IP Helper is required by netsh portproxy.
Set-Service -Name iphlpsvc -StartupType Automatic
Start-Service -Name iphlpsvc

# Replace an existing mapping for this address/port.
netsh interface portproxy delete v4tov4 `
    listenaddress=$listenAddress listenport=$port 2>$null | Out-Null
netsh interface portproxy add v4tov4 `
    listenaddress=$listenAddress listenport=$port `
    connectaddress=127.0.0.1 connectport=$port

$subnet = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -eq $listenAddress } |
    Select-Object -First 1

if ($subnet) {
    $ipBytes = [System.Net.IPAddress]::Parse($listenAddress).GetAddressBytes()
    $prefix = [int]$subnet.PrefixLength
    $networkBytes = [byte[]](0, 0, 0, 0)
    for ($i = 0; $i -lt 4; $i++) {
        $bits = [Math]::Min(8, [Math]::Max(0, $prefix - 8 * $i))
        $maskByte = if ($bits -eq 8) { 255 } elseif ($bits -eq 0) { 0 } else { 256 - [int][Math]::Pow(2, 8 - $bits) }
        $networkBytes[$i] = $ipBytes[$i] -band $maskByte
    }
    $network = [System.Net.IPAddress]::new($networkBytes).ToString()

    $ruleName = "Forge API $port (WSL)"
    Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound `
        -LocalPort $port -Protocol TCP -RemoteAddress "$network/$($subnet.PrefixLength)" `
        -Action Allow | Out-Null
    Write-Host "Firewall rule allows $network/$($subnet.PrefixLength) only."
}

netsh interface portproxy show v4tov4
Write-Host "Forge API should now be reachable from WSL at http://${listenAddress}:$port"
