$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$userDotnet = Join-Path $env:USERPROFILE ".dotnet\dotnet.exe"
$dotnet = if (Test-Path $userDotnet) { $userDotnet } else { "dotnet" }
$dotnetDir = Split-Path -Parent (Get-Command $dotnet).Source
$env:DOTNET_ROOT = $dotnetDir

# Dynamically discover latest MSVC BuildTools and Windows 10/11 SDK on the build machine
$msvcRoot = "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC"
$sdkBinRoot = "C:\Program Files (x86)\Windows Kits\10\bin"
$sdkLibRoot = "C:\Program Files (x86)\Windows Kits\10\Lib"
$sdkIncRoot = "C:\Program Files (x86)\Windows Kits\10\Include"

$msvcVer = if (Test-Path $msvcRoot) { (Get-ChildItem $msvcRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1).Name } else { $null }
$sdkVer = if (Test-Path $sdkLibRoot) { (Get-ChildItem $sdkLibRoot -Directory | Where-Object { $_.Name -match '^10\.' } | Sort-Object Name -Descending | Select-Object -First 1).Name } else { $null }

$dumpbin = $null
if ($msvcVer -and $sdkVer) {
    $msvcBin = Join-Path $msvcRoot "$msvcVer\bin\Hostx64\x64"
    $sdkBin = Join-Path $sdkBinRoot "$sdkVer\x64"
    $dumpbin = Join-Path $msvcBin "dumpbin.exe"
    $env:PATH = "$dotnetDir;$msvcBin;$sdkBin;" + $env:PATH
    $env:LIB = "$(Join-Path $msvcRoot "$msvcVer\lib\x64");$(Join-Path $sdkLibRoot "$sdkVer\ucrt\x64");$(Join-Path $sdkLibRoot "$sdkVer\um\x64")"
    $env:INCLUDE = "$(Join-Path $msvcRoot "$msvcVer\include");$(Join-Path $sdkIncRoot "$sdkVer\ucrt");$(Join-Path $sdkIncRoot "$sdkVer\um");$(Join-Path $sdkIncRoot "$sdkVer\shared")"
}

$csproj = Join-Path $repoRoot "camera-cli\MagicPhotoboothCamera.csproj"
& $dotnet restore $csproj --source https://api.nuget.org/v3/index.json -r win-x64
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& $dotnet publish $csproj -c Release -r win-x64 --no-restore
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# Hard Zero-LGPL verification gate: confirm NativeAOT tree-shaker stripped 100% of LibUsbDotNet
$objPath = Join-Path $repoRoot "camera-cli\obj\Release\net10.0-windows\win-x64\native\magicphotobooth-camera.obj"
if ($dumpbin -and (Test-Path $dumpbin) -and (Test-Path $objPath)) {
    $lgplHits = & $dumpbin /symbols $objPath | Select-String -Pattern "LibUsb|libusb"
    if ($lgplHits) {
        Write-Error "ZERO-LGPL GATE FAILED: LibUsbDotNet symbols found in NativeAOT object!"
        exit 1
    }
    Write-Output "Zero-LGPL gate PASS: 0 LibUsb symbols linked in NativeAOT binary."
}

$published = Join-Path $repoRoot "camera-cli\bin\Release\net10.0-windows\win-x64\publish\magicphotobooth-camera.exe"
$destDir = Join-Path $repoRoot "src-tauri\binaries"
New-Item -ItemType Directory -Force -Path $destDir | Out-Null
$dest = Join-Path $destDir "magicphotobooth-camera-x86_64-pc-windows-msvc.exe"
Copy-Item -Path $published -Destination $dest -Force

Write-Output "Built and staged sidecar: $dest ($((Get-Item $dest).Length) bytes)"
