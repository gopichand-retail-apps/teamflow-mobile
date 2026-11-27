param(
  [Parameter(Mandatory = $true)][string]$PgBin,
  [switch]$Stop
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runtime = Join-Path $root '.local'
$cluster = Join-Path $runtime 'postgres'
$settings = Join-Path $runtime 'connection.env'
$bootSecret = Join-Path $runtime 'cluster.setup'
$bin = (Resolve-Path -LiteralPath $PgBin).Path
$control = Join-Path $bin 'pg_ctl.exe'
$initializer = Join-Path $bin 'initdb.exe'
if (!(Test-Path -LiteralPath $control) -or !(Test-Path -LiteralPath $initializer)) { throw 'Provide a local PostgreSQL bin directory.' }
if ($Stop) {
  if (!(Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) { throw 'No TeamFlow cluster exists here.' }
  & $control -D $cluster -m fast -w stop
  exit $LASTEXITCODE
}
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
if (!(Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) {
  if (Test-Path -LiteralPath $cluster) { throw 'Inspect the existing TeamFlow PostgreSQL directory before retrying.' }
  if (Test-Path -LiteralPath $settings) { throw 'Connection settings exist. Inspect the configured TeamFlow database before retrying.' }
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  [IO.File]::WriteAllText($bootSecret, [Convert]::ToBase64String($bytes), [Text.UTF8Encoding]::new($false))
  & $initializer -D $cluster -U teamflow_cluster --auth=scram-sha-256 --pwfile=$bootSecret --encoding=UTF8 --locale=C
  if ($LASTEXITCODE -ne 0) { throw 'TeamFlow PostgreSQL initialization failed.' }
}
& $control -D $cluster status
if ($LASTEXITCODE -ne 0) {
  & node (Join-Path $PSScriptRoot 'probe-port.mjs') 5753
  if ($LASTEXITCODE -ne 0) { throw 'Port 5753 is occupied. Leave the existing listener running.' }
  & $control -D $cluster -o '-h 127.0.0.1 -p 5753' -l (Join-Path $runtime 'postgres.log') -w start
  if ($LASTEXITCODE -ne 0) { throw 'TeamFlow PostgreSQL did not start.' }
}
if (!(Test-Path -LiteralPath $settings)) {
  & node (Join-Path $PSScriptRoot 'local-db.ts')
  if ($LASTEXITCODE -ne 0) { throw 'TeamFlow database roles could not be initialized.' }
}
if (Test-Path -LiteralPath $bootSecret) { Remove-Item -LiteralPath $bootSecret }
Push-Location -LiteralPath $root
try { & npm.cmd run migrate; if ($LASTEXITCODE -ne 0) { throw 'TeamFlow migration failed.' } }
finally { Pop-Location }
