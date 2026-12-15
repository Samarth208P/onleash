$ErrorActionPreference = 'Stop'
$privateDir = Join-Path $env:USERPROFILE '.leash\services\leash'
$migrationEnv = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.env'))
if (!(Test-Path -LiteralPath $migrationEnv)) {
  throw 'Root .env not found. Follow docs/supabase-setup.md first.'
}
$newPassword = Read-Host 'Enter the new Supabase postgres administrator password (hidden)' -AsSecureString
if ($newPassword.Length -eq 0) { throw 'Password cannot be empty' }
$temporaryEnv = $migrationEnv + '.rotate-' + [guid]::NewGuid().ToString('N')
try {
  New-Item -ItemType File -Path $temporaryEnv | Out-Null
  Set-Acl -LiteralPath $temporaryEnv -AclObject (Get-Acl -LiteralPath $migrationEnv)
  $env:LEASH_NEW_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $newPassword).Password
  $env:LEASH_ROOT_ENV_FILE = $migrationEnv
  $env:LEASH_ROOT_ENV_TEMP = $temporaryEnv
  @'
const fs = require('node:fs');
const {parseEnv} = require('node:util');
try {
const file = process.env.LEASH_ROOT_ENV_FILE;
const input = fs.readFileSync(file, 'utf8');
const pattern = /^LEASH_MIGRATION_DATABASE_URL\s*=.*$/gm;
if ([...input.matchAll(pattern)].length !== 1) throw new Error('Expected one administrator connection');
const values = parseEnv(input);
const url = new URL(values.LEASH_MIGRATION_DATABASE_URL);
if (url.hostname !== 'aws-0-ap-south-1.pooler.supabase.com' || url.username !== 'postgres.shnmpodizdrwtgayfeds') {
  throw new Error('Migration environment does not target the expected onleash administrator');
}
url.password = encodeURIComponent(process.env.LEASH_NEW_ADMIN_PASSWORD);
delete process.env.LEASH_NEW_ADMIN_PASSWORD;
const temporary = process.env.LEASH_ROOT_ENV_TEMP;
const output = input.replace(pattern, () => `LEASH_MIGRATION_DATABASE_URL='${url.href}'`);
const verified = parseEnv(output);
if (verified.LEASH_MIGRATION_DATABASE_URL !== url.href ||
    Object.keys(values).some(key => key !== 'LEASH_MIGRATION_DATABASE_URL' && values[key] !== verified[key])) {
  throw new Error('Other root configuration changed');
}
if (fs.readFileSync(file, 'utf8') !== input) throw new Error('Root configuration changed during update');
fs.writeFileSync(temporary, output, { flag: 'r+', mode: 0o600 });
fs.renameSync(temporary, file);
} catch {
  // Node URL/parser errors can contain their input. Never print credential-bearing errors.
  process.stderr.write('Could not update the private migration environment; verify its path and format.\n');
  process.exitCode = 1;
}
'@ | node
  if ($LASTEXITCODE -ne 0) { throw 'Local administrator credential update failed' }
  ConvertFrom-SecureString $newPassword | Set-Content -LiteralPath (Join-Path $privateDir 'supabase-admin-password.dpapi')
  Write-Output 'Updated the administrator connection in root .env. Other configuration was preserved.'
} finally {
  Remove-Item Env:\LEASH_NEW_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\LEASH_ROOT_ENV_FILE -ErrorAction SilentlyContinue
  Remove-Item Env:\LEASH_ROOT_ENV_TEMP -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $temporaryEnv) { Remove-Item -LiteralPath $temporaryEnv }
  $newPassword = $null
}
