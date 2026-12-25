<#
.SYNOPSIS
    Claude Guard · Windows Fail-Closed Kill-Switch Launcher (PowerShell 5.1 / 7+)

.DESCRIPTION
    Launches Claude Code (or any specified CLI) only after verifying the egress IP,
    country, and optional ISP/ASN via ipinfo.io. While running, a background watchdog
    continuously polls the egress IP; if the residential proxy drops or the IP drifts
    away from the allowed baseline, the watchdog immediately terminates the target
    process tree so Claude Code never runs exposed on a dirty or local IP.

.EXAMPLE
    # Pre-flight check only (verify your Clash/Mihomo residential exit):
    .\tools\claude-guard.ps1 -CheckOnly

.EXAMPLE
    # Launch Claude Code through Clash mixed port (default http://127.0.0.1:7897):
    .\tools\claude-guard.ps1

.EXAMPLE
    # Pass arguments straight through to Claude Code and use TUN/system route:
    .\tools\claude-guard.ps1 -Proxy "" -ExpectedCountry "US" -TargetArgs @("--resume")
#>
[CmdletBinding()]
param(
    [string]$Proxy = $(if ($env:CLAUDE_GUARD_PROXY) { $env:CLAUDE_GUARD_PROXY } elseif ($env:HTTPS_PROXY) { $env:HTTPS_PROXY } else { "http://127.0.0.1:7897" }),
    [string]$ExpectedCountry = $(if ($env:CLAUDE_GUARD_COUNTRY) { $env:CLAUDE_GUARD_COUNTRY } else { "US" }),
    [string]$ExpectedIp = $(if ($env:CLAUDE_GUARD_IP) { $env:CLAUDE_GUARD_IP } else { "" }),
    [string]$ExpectedOrg = $(if ($env:CLAUDE_GUARD_ORG) { $env:CLAUDE_GUARD_ORG } else { "" }),
    [bool]$LockInitialIp = $true,
    [int]$IntervalSec = 20,
    [int]$MaxFails = 2,
    [int]$TimeoutSec = 8,
    [string]$CheckUrl = "https://ipinfo.io/json",
    [string]$TargetCommand = "claude",
    [switch]$CheckOnly,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$TargetArgs = @()
)

$ErrorActionPreference = "Stop"

# Strip leading "--" separator if caller used it to forward arguments
if ($TargetArgs.Count -gt 0 -and $TargetArgs[0] -eq "--") {
    if ($TargetArgs.Count -gt 1) {
        $TargetArgs = $TargetArgs[1..($TargetArgs.Count - 1)]
    } else {
        $TargetArgs = @()
    }
}

$allowedCountries = @($ExpectedCountry.Split(",") | ForEach-Object { $_.Trim().ToUpperInvariant() } | Where-Object { $_ })

function Invoke-IpProbe {
    param(
        [string]$Url,
        [string]$ProxyUrl,
        [int]$Timeout
    )
    $curlCmd = Get-Command "curl.exe" -ErrorAction SilentlyContinue
    if ($curlCmd) {
        $argsList = @("--silent", "--show-error", "--fail", "--max-time", "$Timeout")
        if ($ProxyUrl) {
            $argsList += @("--proxy", $ProxyUrl)
        }
        $argsList += $Url
        $raw = & $curlCmd.Source @argsList 2>&1
        if ($LASTEXITCODE -ne 0) {
            throw "curl probe failed (exit $LASTEXITCODE): $($raw -join ' ')"
        }
        return ($raw -join "`n") | ConvertFrom-Json
    }

    $irmParams = @{
        Uri        = $Url
        TimeoutSec = $Timeout
        Method     = "Get"
    }
    if ($ProxyUrl) {
        $irmParams.Proxy = $ProxyUrl
    }
    return Invoke-RestMethod @irmParams
}

function Test-EgressInfo {
    param(
        $Info,
        [string[]]$Countries,
        [string]$IpPrefix,
        [string]$OrgPattern,
        [string]$LockedIp
    )
    if (-not $Info -or -not $Info.ip) {
        return "Empty or invalid JSON response from IP check endpoint"
    }
    $ip = [string]$Info.ip
    $country = if ($Info.country) { ([string]$Info.country).Trim().ToUpperInvariant() } else { "" }
    $org = if ($Info.org) { [string]$Info.org } else { "" }

    if ($Countries.Count -gt 0 -and ($Countries -notcontains $country)) {
        return "Country mismatch: got '$country' (IP: $ip), expected one of [$($Countries -join ', ')]"
    }
    if ($IpPrefix -and -not $ip.StartsWith($IpPrefix)) {
        return "IP prefix mismatch: got '$ip', expected prefix '$IpPrefix'"
    }
    if ($OrgPattern -and ($org -notmatch $OrgPattern)) {
        return "Org/ASN mismatch: got '$org', expected pattern '$OrgPattern'"
    }
    if ($LockedIp -and ($ip -ne $LockedIp)) {
        return "Egress IP drifted mid-session: was '$LockedIp', now '$ip' ($country / $org)"
    }
    return $null
}

Write-Host "[Claude-Guard] Pre-flight check via $CheckUrl (proxy: $(if ($Proxy) { $Proxy } else { 'system/direct' }))..." -ForegroundColor Cyan

try {
    $initialInfo = Invoke-IpProbe -Url $CheckUrl -ProxyUrl $Proxy -Timeout $TimeoutSec
} catch {
    Write-Host "[Claude-Guard] BLOCKED: Pre-flight probe failed: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

$initialErr = Test-EgressInfo -Info $initialInfo -Countries $allowedCountries -IpPrefix $ExpectedIp -OrgPattern $ExpectedOrg -LockedIp ""
if ($initialErr) {
    Write-Host "[Claude-Guard] BLOCKED: $initialErr" -ForegroundColor Red
    exit 1
}

$lockedIp = if ($LockInitialIp) { [string]$initialInfo.ip } else { "" }
$cityText = if ($initialInfo.city) { "$($initialInfo.city), " } else { "" }
Write-Host "[Claude-Guard] PASS: IP=$($initialInfo.ip) | Country=$($initialInfo.country) | ${cityText}Org=$($initialInfo.org)" -ForegroundColor Green
if ($lockedIp) {
    Write-Host "[Claude-Guard] Session IP lock enabled: $lockedIp (interval=${IntervalSec}s, maxFails=$MaxFails)" -ForegroundColor DarkGray
}

if ($CheckOnly) {
    exit 0
}

$resolvedCmd = Get-Command $TargetCommand -ErrorAction SilentlyContinue
if (-not $resolvedCmd) {
    Write-Host "[Claude-Guard] ERROR: Target command '$TargetCommand' not found on PATH." -ForegroundColor Red
    exit 127
}

# Snapshot existing child processes of this PowerShell host so the kill-switch only terminates newly launched target trees
$parentPid = $PID
$beforeChildren = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $parentPid" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessId)

# Shared cross-runspace state
$state = [hashtable]::Synchronized(@{
    Stop        = $false
    Tripped     = $false
    TripReason  = ""
})

$watchdogCode = {
    param(
        $State, $ParentPid, $BeforePids, $Url, $ProxyUrl, $Timeout,
        $Countries, $IpPrefix, $OrgPattern, $LockedIp, $Interval, $MaxFailCount
    )
    $curlCmd = Get-Command "curl.exe" -ErrorAction SilentlyContinue
    $fails = 0

    while (-not $State.Stop) {
        $elapsed = 0
        while ($elapsed -lt ($Interval * 10) -and -not $State.Stop) {
            Start-Sleep -Milliseconds 100
            $elapsed++
        }
        if ($State.Stop) { break }

        $errReason = $null
        try {
            $info = $null
            if ($curlCmd) {
                $argsList = @("--silent", "--show-error", "--fail", "--max-time", "$Timeout")
                if ($ProxyUrl) { $argsList += @("--proxy", $ProxyUrl) }
                $argsList += $Url
                $raw = & $curlCmd.Source @argsList 2>&1
                if ($LASTEXITCODE -ne 0) { throw "curl exit $LASTEXITCODE" }
                $info = ($raw -join "`n") | ConvertFrom-Json
            } else {
                $irm = @{ Uri = $Url; TimeoutSec = $Timeout; Method = "Get" }
                if ($ProxyUrl) { $irm.Proxy = $ProxyUrl }
                $info = Invoke-RestMethod @irm
            }

            if (-not $info -or -not $info.ip) {
                $errReason = "Empty IP response"
            } else {
                $ip = [string]$info.ip
                $country = if ($info.country) { ([string]$info.country).Trim().ToUpperInvariant() } else { "" }
                $org = if ($info.org) { [string]$info.org } else { "" }
                if ($Countries.Count -gt 0 -and ($Countries -notcontains $country)) {
                    $errReason = "Country mismatch: got '$country' (IP: $ip)"
                } elseif ($IpPrefix -and -not $ip.StartsWith($IpPrefix)) {
                    $errReason = "IP prefix mismatch: got '$ip'"
                } elseif ($OrgPattern -and ($org -notmatch $OrgPattern)) {
                    $errReason = "Org/ASN mismatch: got '$org'"
                } elseif ($LockedIp -and ($ip -ne $LockedIp)) {
                    $errReason = "IP drifted mid-session: was '$LockedIp', now '$ip' ($country)"
                }
            }
        } catch {
            $errReason = "Probe error: $($_.Exception.Message)"
        }

        if ($errReason) {
            $fails++
            if ($fails -ge $MaxFailCount) {
                $State.Tripped = $true
                $State.TripReason = $errReason
                $State.Stop = $true

                $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $ParentPid" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessId)
                foreach ($cid in $children) {
                    if ($BeforePids -notcontains $cid) {
                        & taskkill.exe /PID $cid /T /F 2>&1 | Out-Null
                    }
                }
                break
            }
        } else {
            $fails = 0
        }
    }
}

$runspace = [runspacefactory]::CreateRunspace()
$runspace.Open()
$psWatchdog = [powershell]::Create()
$psWatchdog.Runspace = $runspace
[void]$psWatchdog.AddScript($watchdogCode).AddParameters(@(
    $state, $parentPid, $beforeChildren, $CheckUrl, $Proxy, $TimeoutSec,
    $allowedCountries, $ExpectedIp, $ExpectedOrg, $lockedIp, $IntervalSec, $MaxFails
))
$asyncHandle = $psWatchdog.BeginInvoke()

$exitCode = 0
try {
    & $resolvedCmd.Source @TargetArgs
    $exitCode = $LASTEXITCODE
} finally {
    $state.Stop = $true
    try {
        [void]$psWatchdog.EndInvoke($asyncHandle)
    } catch {
        # Ignore teardown races
    }
    $psWatchdog.Dispose()
    $runspace.Close()
    $runspace.Dispose()
}

if ($state.Tripped) {
    Write-Host ""
    Write-Host "==================================================================" -ForegroundColor Red
    Write-Host "[Claude-Guard] KILL-SWITCH TRIGGERED! Target process terminated." -ForegroundColor Red
    Write-Host "[Claude-Guard] Reason: $($state.TripReason)" -ForegroundColor Yellow
    Write-Host "==================================================================" -ForegroundColor Red
    exit 99
}

exit $exitCode
