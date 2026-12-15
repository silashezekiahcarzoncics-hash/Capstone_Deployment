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
        throw "$Label failed (exit code $LASTEXITCODE). Stop here and share the error text, with any credentials removed."
    }
}

$cliPath = Join-Path $PSScriptRoot "..\node_modules\.bin\supabase.cmd"
if (-not (Test-Path -LiteralPath $cliPath)) {
    throw "Supabase CLI is missing. From the project folder run: npm.cmd install --no-save supabase"
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker was not found. Install Docker Desktop and open it before running this script."
}

try {
    docker info --format '{{.ServerVersion}}' *> $null
    if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running. Open Docker Desktop, wait for it to start, and try again." }
}
catch {
    throw "Docker Desktop is not ready. Open Docker Desktop, wait for it to start, and try again."
}

$oldDbUrl = Read-HiddenText "Old project's fresh database connection string"
$newDbUrl = Read-HiddenText "New project's database connection string"
$oldDbUrl = $oldDbUrl.Trim()
$newDbUrl = $newDbUrl.Trim()

try {
    $oldUri = [Uri]$oldDbUrl
    $newUri = [Uri]$newDbUrl
}
catch {
    throw "A connection string was not a valid URI. Start the script again and enter each full PostgreSQL URI at its prompt."
}

if ($oldUri.Host -eq $newUri.Host) {
    throw "The old and new connection strings point to the same project. No dump or restore was run."
}
if (@("postgresql", "postgres") -notcontains $oldUri.Scheme -or @("postgresql", "postgres") -notcontains $newUri.Scheme) {
    Write-Host "Received URI schemes old='$($oldUri.Scheme)' and new='$($newUri.Scheme)'; continuing so the database client can report the exact connection issue."
}

$dumpDir = Join-Path ([IO.Path]::GetTempPath()) ("supabase-copy-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $dumpDir | Out-Null
$dockerMount = "type=bind,source=$dumpDir,target=/backup"

Write-Host "`nDumping the source database to a temporary folder..."
Invoke-Checked "Dumping database roles" {
    & $cliPath db dump --remote $oldDbUrl -f (Join-Path $dumpDir "roles.sql") --role-only
}
Invoke-Checked "Dumping database schema" {
    & $cliPath db dump --remote $oldDbUrl -f (Join-Path $dumpDir "schema.sql")
}
Invoke-Checked "Dumping database data" {
    & $cliPath db dump --remote $oldDbUrl -f (Join-Path $dumpDir "data.sql") --use-copy --data-only -x "storage.buckets_vectors" -x "storage.vector_indexes"
}

Write-Host "`nRestoring into the new project... This may take several minutes."
Invoke-Checked "Restoring database" {
    & docker run --rm --mount $dockerMount postgres:17 psql $newDbUrl --single-transaction --set ON_ERROR_STOP=1 --file /backup/roles.sql --file /backup/schema.sql --command "SET session_replication_role = replica" --file /backup/data.sql
}

Write-Host "`nDatabase copy finished. Temporary dump files are at: $dumpDir"
Write-Host "This copies database roles, schema, and data. Supabase Auth users, Storage objects, Edge Functions, and project settings need separate migration."
Write-Host "Update this app's .env with the new project's SUPABASE_URL and SUPABASE_SECRET_KEY, then restart the backend."
