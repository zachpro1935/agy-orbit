param(
  [string]$Version = "latest"
)

$ErrorActionPreference = "Stop"

$Repo = "zachpro1935/agy-orbit"
$PluginDir = Join-Path $HOME ".gemini\config\plugins\agy-orbit"
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-orbit-install-" + [Guid]::NewGuid().ToString("N"))

try {
  New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
  $ZipPath = Join-Path $TempDir "agy-orbit.zip"

  if ($Version -eq "latest") {
    $ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
    $Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ "User-Agent" = "agy-orbit-installer" }
    $Asset = $Release.assets | Where-Object { $_.name -like "agy-orbit-*.zip" } | Select-Object -First 1
    if (-not $Asset) {
      throw "No agy-orbit-*.zip asset found in latest release."
    }
    $DownloadUrl = $Asset.browser_download_url
    $Tag = $Release.tag_name
  } else {
    $Tag = $Version
    $DownloadUrl = "https://github.com/$Repo/releases/download/$Tag/agy-orbit-$Tag.zip"
  }

  Write-Host "[agy-orbit] Downloading $Tag from $DownloadUrl..."
  Invoke-WebRequest -Uri $DownloadUrl -OutFile $ZipPath -Headers @{ "User-Agent" = "agy-orbit-installer" }

  $ExtractDir = Join-Path $TempDir "extracted"
  Expand-Archive -Path $ZipPath -DestinationPath $ExtractDir -Force

  New-Item -ItemType Directory -Force -Path $PluginDir | Out-Null
  Copy-Item -Path (Join-Path $ExtractDir "*") -Destination $PluginDir -Recurse -Force

  Write-Host "[agy-orbit] Installed $Tag to $PluginDir"
  Write-Host "[agy-orbit] Existing settings/pricing in `${PLUGIN_DATA} are preserved."
  Write-Host "[agy-orbit] Restart or refresh MCP Servers in Antigravity Customizations -> Agy Orbit."
} finally {
  if (Test-Path $TempDir) {
    Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
