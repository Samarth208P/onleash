param([switch]$Production)
$ErrorActionPreference = 'Stop'
if (-not $Production) { throw 'Use -Production deliberately. Preview deployments must not receive production SQL/signing secrets.' }
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stage = Join-Path ([IO.Path]::GetTempPath()) ('leash-api-deploy-' + [guid]::NewGuid().ToString('N'))
Push-Location $repo
try {
  # CLI 68.6 applies HTTP overrides from --local-config but does not build its daemons.
  # Stage only the CLI upload allowlist, then give the cloud builder the standard filename.
  $json = & vercel deploy --project onleash-api --scope samarth208ps-projects --local-config vercel.api.json --dry --json
  if ($LASTEXITCODE -ne 0) { throw 'Upload inspection failed' }
  $manifest = $json | ConvertFrom-Json
  New-Item -ItemType Directory -Path $stage | Out-Null
  foreach ($file in $manifest.files) {
    if ($file.mode -eq 16822) { continue }
    $relative = $file.path.Replace('\', '/')
    if ($relative -match '(^|/)(\.env[^/]*|\.leash|\.secrets|private-keys|keystores|output|tmp|\.git|\.vercel|artifacts)(/|$)|\.(pem|key|pfx|p12|jks|keystore)$') {
      throw 'Upload inspection found a private/generated path; deployment stopped'
    }
    $source = [IO.Path]::GetFullPath((Join-Path $repo $relative))
    $target = [IO.Path]::GetFullPath((Join-Path $stage $relative))
    if (-not $source.StartsWith($repo + [IO.Path]::DirectorySeparatorChar) -or
        -not $target.StartsWith($stage + [IO.Path]::DirectorySeparatorChar)) { throw 'Upload path escaped temporary upload directory' }
    New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
    Copy-Item -LiteralPath $source -Destination $target
  }
  Copy-Item -LiteralPath (Join-Path $repo 'vercel.api.json') -Destination (Join-Path $stage 'vercel.json')
  & vercel deploy --cwd $stage --project onleash-api --scope samarth208ps-projects --prod --yes --logs
  if ($LASTEXITCODE -ne 0) { throw 'API deployment failed; inspect deployment before retrying' }
} finally {
  Pop-Location
  $resolvedStage = [IO.Path]::GetFullPath($stage)
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
  if ($resolvedStage.StartsWith($tempRoot + [IO.Path]::DirectorySeparatorChar) -and
      (Split-Path $resolvedStage -Leaf) -match '^leash-api-deploy-[a-f0-9]{32}$' -and
      (Test-Path -LiteralPath $resolvedStage)) { Remove-Item -LiteralPath $resolvedStage -Recurse -Force }
}
