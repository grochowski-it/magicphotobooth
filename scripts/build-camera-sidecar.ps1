$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$dotnet = if (Test-Path "C:\Users\mateu\.dotnet\dotnet.exe") { "C:\Users\mateu\.dotnet\dotnet.exe" } else { "dotnet" }
$env:DOTNET_ROOT = Split-Path -Parent $dotnet

$msvcBin = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\bin\Hostx64\x64"
$sdkBin = "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64"
if (Test-Path $msvcBin) {
    $env:PATH = "$(Split-Path -Parent $dotnet);$msvcBin;$sdkBin;" + $env:PATH
    $env:LIB = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\lib\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\ucrt\x64;C:\Program Files (x86)\Windows Kits\10\Lib\10.0.26100.0\um\x64"
    $env:INCLUDE = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC\14.44.35207\include;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\ucrt;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\um;C:\Program Files (x86)\Windows Kits\10\Include\10.0.26100.0\shared"
}

$csproj = Join-Path $repoRoot "camera-cli\MagicPhotoboothCamera.csproj"
& $dotnet restore $csproj --source https://api.nuget.org/v3/index.json -r win-x64
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $dotnet publish $csproj -c Release -r win-x64 --no-restore
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$published = Join-Path $repoRoot "camera-cli\bin\Release\net10.0-windows\win-x64\publish\magicphotobooth-camera.exe"
$destDir = Join-Path $repoRoot "src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null
$dest = Join-Path $destDir "magicphotobooth-camera-x86_64-pc-windows-msvc.exe"
Copy-Item -Path $published -Destination $dest -Force

Write-Output "Built and staged sidecar: $dest ($((Get-Item $dest).Length) bytes)"
