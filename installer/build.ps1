[CmdletBinding()]
param([string]$Output = '')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'native\common.ps1')
if (-not $Output) { $Output = Join-Path (Split-Path -Parent $root) 'AmneziaBrowserVPN-Setup.exe' }
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)

$toolchain = Resolve-GoToolchain
if (-not $toolchain) { throw 'Для сборки пакета требуется Go 1.25 или новее.' }
$compilerDir = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $compilerDir 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Не найден компилятор .NET Framework.' }

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stage = Join-Path $tempRoot ('amnezia-setup-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $stage 'payload'
$previous = @{}
foreach ($name in @('GOOS', 'GOARCH', 'CGO_ENABLED', 'GOROOT', 'PATH', 'GO111MODULE', 'GOPATH', 'GOCACHE')) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
    Set-GoBuildEnvironment -GoExe $toolchain.Path
    foreach ($relative in @('extension', 'native')) {
        New-Item -ItemType Directory -Path (Join-Path $payload $relative) -Force | Out-Null
    }
    foreach ($file in @(
        'extension\manifest.json', 'extension\popup.css', 'extension\popup.html',
        'extension\popup.js', 'extension\routing.js', 'extension\service-worker.js',
        'extension\amnezia-logo.png', 'extension\AMNEZIA-LOGO-LICENSE.txt', 'extension\REACT-BITS-LICENSE.txt', 'extension\UI-SOURCES.md',
        'native\common.ps1', 'native\install.ps1', 'native\THIRD_PARTY.md',
        'install.ps1', 'uninstall.ps1', 'uninstall.bat'
    )) {
        Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $payload $file)
    }

    $env:GOOS = 'windows'
    $env:CGO_ENABLED = '0'
    Push-Location (Join-Path $root 'native')
    try {
        foreach ($architecture in @('amd64', 'arm64')) {
            $env:GOARCH = $architecture
            $destination = Join-Path $payload "native\prebuilt\$architecture"
            New-Item -ItemType Directory -Path $destination | Out-Null
            & $toolchain.Path build -trimpath -buildvcs=false -ldflags '-s -w' -o (Join-Path $destination $script:HostExeName) .
            if ($LASTEXITCODE -ne 0) { throw "Сбой сборки Native Messaging для $architecture." }
        }
    } finally { Pop-Location }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = Join-Path $stage 'payload.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($payload, $archive)
    $exe = Join-Path $stage 'Setup.exe'
    & $compiler /nologo /target:exe /platform:anycpu /codepage:65001 "/out:$exe" "/resource:$archive,payload.zip" '/reference:System.IO.Compression.dll,System.IO.Compression.FileSystem.dll' (Join-Path $PSScriptRoot 'Setup.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Сбой сборки распаковщика.' }
    Copy-Item -LiteralPath $exe -Destination $Output -Force
    Get-Item -LiteralPath $Output
} finally {
    foreach ($name in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
    $stage = [IO.Path]::GetFullPath($stage)
    if ((Split-Path -Parent $stage) -eq $tempRoot.TrimEnd('\') -and (Test-Path -LiteralPath $stage)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
