#Requires -Version 5.1
<#
  Flux Signal Radar - one-command installer for Windows.

  Run from the project folder in PowerShell:
      powershell -ExecutionPolicy Bypass -File .\install.ps1

  It installs Node.js if needed, installs the packages, sets up your database
  and .env.local (npm run setup), and optionally pushes to a private GitHub
  repo and deploys to Vercel. Safe to run again.
#>
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}
function Yes($q) { (Read-Host "$q (y/N)") -match '^(y|yes)$' }
function Run($exe, [string[]]$a) {
  & $exe @a
  if ($LASTEXITCODE -ne 0) { throw "'$exe $($a -join ' ')' failed (exit code $LASTEXITCODE)." }
}
function NodeOk {
  if (-not (Has "node")) { return $false }
  $v = (node -v) -replace '^v', ''
  return ([version]($v.Split('.')[0..1] -join '.')) -ge [version]"22.18"
}

try {
  Step "1/6  Checking Node.js (needs 22.18 or newer)"
  if (-not (NodeOk)) {
    if (-not (Has "winget")) { throw "Node.js 22.18+ is missing and winget is not available. Install Node.js LTS from https://nodejs.org then run this script again." }
    Write-Host "Installing Node.js LTS (a Windows prompt may ask for permission)..."
    winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    Refresh-Path
    if (-not (NodeOk)) { throw "Node.js was installed but this window cannot see it yet. Close PowerShell, open a new one, and run the script again." }
  }
  Write-Host "Node $(node -v) OK"

  Step "2/6  Installing packages (a few minutes the first time)"
  Run "npm" @("install", "--no-audit", "--no-fund")

  Step "3/6  Setting up Supabase and your .env.local"
  Run "npm" @("run", "setup")

  Step "4/6  Quick self-test"
  Run "npm" @("test")

  Step "5/6  GitHub (optional)"
  if (Yes "Create a private GitHub repo called flux-signal-radar and push this code?") {
    if (-not (Has "git")) { winget install --id Git.Git -e --accept-package-agreements --accept-source-agreements; Refresh-Path }
    if (-not (Has "gh")) { winget install --id GitHub.cli -e --accept-package-agreements --accept-source-agreements; Refresh-Path }
    if (-not (Has "git") -or -not (Has "gh")) { throw "Git or GitHub CLI is not visible yet. Open a new PowerShell window and run this script again." }
    $loggedIn = $true
    try { & gh auth status *> $null; if ($LASTEXITCODE -ne 0) { $loggedIn = $false } } catch { $loggedIn = $false }
    if (-not $loggedIn) { Run "gh" @("auth", "login", "--web", "--git-protocol", "https") }
    if (-not (Test-Path ".git")) { Run "git" @("init", "-b", "main") }
    if (-not (git config user.email)) {
      Run "git" @("config", "user.email", (Read-Host "Your email for git commits"))
      Run "git" @("config", "user.name", (Read-Host "Your name for git commits"))
    }
    Run "git" @("add", "-A")
    try { & git commit -m "Flux Signal Radar" *> $null } catch { }   # "nothing to commit" is fine
    $hasRemote = (git remote) -contains "origin"
    if ($hasRemote) { Run "git" @("push", "-u", "origin", "main") }
    else { Run "gh" @("repo", "create", "flux-signal-radar", "--private", "--source", ".", "--remote", "origin", "--push") }
    Write-Host "Pushed. .env.local was NOT included (it is gitignored)." -ForegroundColor Green
  }

  Step "6/6  Deploy to Vercel (optional)"
  if (Yes "Deploy to Vercel now? (needs a free Vercel account)") {
    Run "npm" @("run", "deploy")
  } else {
    Write-Host "Skipped. Run  npm run deploy  whenever you are ready, or  npm run dev  to try it locally."
  }

  Write-Host "`nAll done." -ForegroundColor Green
}
catch {
  Write-Host "`nSTOPPED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Fix the problem above and run the script again; it is safe to repeat." -ForegroundColor Yellow
  exit 1
}
