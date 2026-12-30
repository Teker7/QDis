# Builds the extension and syncs every output location.
#
# IMPORTANT: Chrome loads the unpacked extension from
#   youtube-dislike-menu-1.0.0\youtube-dislike-menu
# (not from the project root), and the user updates it with the "Reload"
# button on chrome://extensions. This script copies the current sources into
# that folder and also creates youtube-dislike-menu-<version>.zip in the root.
#
# Usage (from the project root):  pwsh tools/build.ps1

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
  'mocha.mp3',
  'README.md'
)

$loadedDir = Join-Path $root 'youtube-dislike-menu-1.0.0\youtube-dislike-menu'
New-Item -ItemType Directory -Force -Path $loadedDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $loadedDir 'icons') | Out-Null

foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination $loadedDir -Force
}
Copy-Item -Path (Join-Path $root 'icons\*') -Destination (Join-Path $loadedDir 'icons') -Force
New-Item -ItemType Directory -Force -Path (Join-Path $loadedDir 'fonts') | Out-Null
Copy-Item -Path (Join-Path $root 'fonts\*') -Destination (Join-Path $loadedDir 'fonts') -Force
# _locales: localized extension name/description for chrome://extensions and the store.
$localesDir = Join-Path $loadedDir '_locales'
if (Test-Path -LiteralPath $localesDir) { Remove-Item -LiteralPath $localesDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $localesDir | Out-Null
Copy-Item -Path (Join-Path $root '_locales\*') -Destination $localesDir -Recurse -Force
Write-Host "Synced sources to $loadedDir (version $version)"

# Create the release zip: youtube-dislike-menu/<files>.
$zipPath = Join-Path $root ("youtube-dislike-menu-$version.zip")
$stageRoot = Join-Path $root ('_pkg-' + [guid]::NewGuid().ToString('N'))
$stageDir = Join-Path $stageRoot 'youtube-dislike-menu'
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
try {
  foreach ($file in $files) {
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination $stageDir -Force
  }
  Copy-Item -Path (Join-Path $root 'icons') -Destination $stageDir -Recurse -Force
  Copy-Item -Path (Join-Path $root 'fonts') -Destination $stageDir -Recurse -Force
  Copy-Item -Path (Join-Path $root '_locales') -Destination $stageDir -Recurse -Force
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  Compress-Archive -Path $stageDir -DestinationPath $zipPath -CompressionLevel Optimal
} finally {
  Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Created $zipPath"
