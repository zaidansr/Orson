# Optional, local to this checkout. No elevation or changes to the system installation.
$ErrorActionPreference = 'Stop'
$cache = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../production/cache'))
$folder = 'blender-4.3.2-windows-x64'
$target = Join-Path $cache "$folder/blender.exe"
if (Test-Path -LiteralPath $target -PathType Leaf) {
    Write-Output "Blender is ready at $target"
    return
}
New-Item -Path $cache -ItemType Directory -Force | Out-Null
$archive = Join-Path $cache "$folder.zip"
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri "https://download.blender.org/release/Blender4.3/$folder.zip" -OutFile $archive -UseBasicParsing
$checksum = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
if ($checksum -ne '933a62a770c941e316535f893629ff106ddd2aa5a956f0081ec557439073d4f6') {
    throw 'Blender archive failed verification. Check the download before installing.'
}
Expand-Archive -LiteralPath $archive -DestinationPath $cache -Force
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
    throw "Missing $target after extraction."
}
Write-Output "Blender is ready at $target"
