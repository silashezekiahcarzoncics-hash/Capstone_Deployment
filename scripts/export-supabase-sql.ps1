$ErrorActionPreference = "Stop"

function Read-HiddenText([string]$Prompt) {
    $secureValue = Read-Host $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue)
    try {
        [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

function Invoke-Checked([string]$Label, [scriptblock]$Command) {
    Write-Host "`n$Label"
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Label failed (exit code $LASTEXITCODE). The export stopped; no database changes were made."
    }
}

$cliPath = Join-Path $PSScriptRoot "..\node_modules\.bin\supabase.cmd"
if (-not (Test-Path -LiteralPath $cliPath)) {
    throw "Supabase CLI is missing. From the project folder run: npm.cmd install --no-save supabase"
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker was not found. Install Docker Desktop and open it before running this script."
}

docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) {
    throw "Docker Desktop is not ready. Open Docker Desktop, wait for it to start, and try again."
}

$dbUrl = (Read-HiddenText "Current Supabase project's fresh Connect > URI string").Trim()
try {
    $databaseUri = [Uri]$dbUrl
}
catch {
    throw "That was not a valid PostgreSQL URI. Enter the full URI from Supabase Connect, without labels or a psql command."
}
if (@("postgresql", "postgres") -notcontains $databaseUri.Scheme) {
    Write-Host "Detected URI scheme '$($databaseUri.Scheme)'; continuing so the database client can report any connection issue."
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$exportDir = Join-Path $PSScriptRoot "..\supabase\exports\current-$timestamp"
New-Item -ItemType Directory -Path $exportDir -Force | Out-Null

Write-Host "Exporting database from host $($databaseUri.Host) into $exportDir"
Invoke-Checked "Exporting database roles" {
    & $cliPath db dump --remote $dbUrl -f (Join-Path $exportDir "roles.sql") --role-only
}
Invoke-Checked "Exporting database schema" {
    & $cliPath db dump --remote $dbUrl -f (Join-Path $exportDir "schema.sql")
}
Invoke-Checked "Exporting database data" {
    & $cliPath db dump --remote $dbUrl -f (Join-Path $exportDir "data.sql") --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
}

Write-Host "`nSQL export finished: $((Resolve-Path $exportDir).Path)"
Write-Host "Files: roles.sql, schema.sql, and data.sql. Supabase Auth users, Storage objects, Edge Functions, and project settings are not included."
