# Builds the extension and syncs every output location.
#
# Chrome loads the unpacked extension from
#   youtube-dislike-menu-1.0.0\youtube-dislike-menu
# (not from the project root), and the user updates it with the "Reload"
# button on chrome://extensions. This script rebuilds that folder from the
# sources, creates QDis-<version>.zip in the root and checks
# that the resulting archive is complete and portable.
#
# README: the repository README.md is the GitHub version and embeds screenshots
# from docs/images/. The loaded folder and the ZIP get README.package.md
# instead, renamed to README.md inside the package, so the package contains no
# broken image links.
#
# Usage (from the project root):
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\build.ps1
#   pwsh tools/build.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $root 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$version = $manifest.version

$files = @(
  'manifest.json',
  'i18n.js',
  'content.js',
  'bridge.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'ytdl-core.js',
  'poop.mp3',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.package.md'
)

# Package-only renames: source file in the repository -> file name in the
# loaded folder and in the ZIP.
$renames = @{
  'README.package.md' = 'README.md'
}

function Get-PackageName([string]$file) {
  if ($renames.ContainsKey($file)) {
    return $renames[$file]
  }
  return $file
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is required for the preflight check (tools/validate.cjs).'
}
& node (Join-Path $root 'tools\validate.cjs')
if ($LASTEXITCODE -ne 0) {
  throw 'Preflight validation failed; the build was not changed.'
}

$loadedDir = Join-Path $root 'youtube-dislike-menu-1.0.0\youtube-dislike-menu'

# Rebuild the unpacked copy from scratch so deleted/renamed sources cannot
# linger there (the old build only overwrote files and left stale ones behind).
if (Test-Path -LiteralPath $loadedDir) {
  Remove-Item -LiteralPath $loadedDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $loadedDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $loadedDir 'icons') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $loadedDir 'fonts') | Out-Null

foreach ($file in $files) {
  $packageName = Get-PackageName $file
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $loadedDir $packageName) -Force
}
Copy-Item -Path (Join-Path $root 'icons\*') -Destination (Join-Path $loadedDir 'icons') -Force
Copy-Item -Path (Join-Path $root 'fonts\*') -Destination (Join-Path $loadedDir 'fonts') -Force
Copy-Item -Path (Join-Path $root '_locales') -Destination $loadedDir -Recurse -Force
Write-Host "Synced sources to $loadedDir (version $version)"

# Create the release zip QDis-<version>.zip with the extension files at the
# archive root (no extra wrapper folder).
$zipPath = Join-Path $root ("QDis-$version.zip")
$stageRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('qdis-pkg-' + [guid]::NewGuid().ToString('N'))
$stageDir = $stageRoot
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
try {
  foreach ($file in $files) {
    $packageName = Get-PackageName $file
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $stageDir $packageName) -Force
  }
  Copy-Item -Path (Join-Path $root 'icons') -Destination $stageDir -Recurse -Force
  Copy-Item -Path (Join-Path $root 'fonts') -Destination $stageDir -Recurse -Force
  Copy-Item -Path (Join-Path $root '_locales') -Destination $stageDir -Recurse -Force

  # The packaged README must not link to screenshots that are not shipped.
  $packagedReadme = Get-Content -LiteralPath (Join-Path $stageDir 'README.md') -Raw
  if ($packagedReadme -match 'docs/images/') {
    throw 'Packaged README.md references docs/images/ (screenshots are not shipped in the ZIP)'
  }
  if ($packagedReadme -match '!\[[^\]]*\]\(') {
    throw 'Packaged README.md must not embed images (screenshots are not shipped in the ZIP)'
  }

  if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
  }
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::Open(
    $zipPath,
    [System.IO.Compression.ZipArchiveMode]::Create
  )
  try {
    Get-ChildItem -LiteralPath $stageRoot -Recurse -File |
      Sort-Object FullName |
      ForEach-Object {
        $relative = $_.FullName.Substring($stageRoot.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $archive,
          $_.FullName,
          $relative,
          [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
      }
  } finally {
    $archive.Dispose()
  }

  # Postflight: no backslashes in entry names, no missing or extra files.
  $expected = @(
    Get-ChildItem -LiteralPath $stageDir -Recurse -File |
      ForEach-Object {
        $_.FullName.Substring($stageDir.Length + 1).Replace('\', '/')
      } |
      Sort-Object
  )
  $check = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    $entries = @($check.Entries | ForEach-Object { $_.FullName })
    $badNames = @($entries | Where-Object { $_ -match '\\' })
    if ($badNames.Count -gt 0) {
      throw ('ZIP contains backslash entry names: ' + ($badNames -join ', '))
    }
    $forbidden = @($entries | Where-Object {
      $_ -match '\.zip$' -or
      $_ -match '(^|/)DO_NOT_OPEN_01\.md$' -or
      $_ -match '(^|/)README\.package\.md$'
    })
    if ($forbidden.Count -gt 0) {
      throw ('ZIP must not contain archives, internal notes or package-only sources: ' + ($forbidden -join ', '))
    }
    $actual = @($entries | Sort-Object)
    $diff = @(Compare-Object -ReferenceObject $expected -DifferenceObject $actual)
    if ($diff.Count -gt 0) {
      throw ('ZIP contents do not match the staged files: ' + (($diff | Out-String).Trim()))
    }
  } finally {
    $check.Dispose()
  }
} finally {
  Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Created $zipPath"
