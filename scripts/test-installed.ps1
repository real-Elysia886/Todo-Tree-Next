# Test the installed Windows VSIX using disposable Code profile and extension directories.
param([Parameter(Mandatory)][string]$Vsix)
$ErrorActionPreference='Stop'
$project=Split-Path $PSScriptRoot -Parent
$pkg=Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json
$code=Get-Item -LiteralPath $env:VSCODE_EXECUTABLE
$cli=Join-Path $code.Directory.FullName 'bin/code.cmd'
$archive=Get-Item -LiteralPath $Vsix
if ($archive.Name -ne "$($pkg.name)-win32-x64-$($pkg.version).vsix") {throw 'Expected the Windows x64 archive for this revision'}
$parent=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$testRoot=Join-Path $parent ('todo-tree-install-'+[guid]::NewGuid().ToString('N'))
$extensions=Join-Path $testRoot 'extensions'
$profileDir=Join-Path $testRoot 'profile'
$previous=$env:EXTENSION_PATH
$codeArgs=@('--user-data-dir',$profileDir,'--extensions-dir',$extensions,'--disable-telemetry','--disable-updates')
New-Item -ItemType Directory -Path $testRoot | Out-Null
try {
    & $cli @codeArgs --install-extension $archive.FullName
    if ($LASTEXITCODE -ne 0) {throw 'VS Code installation failed'}
    $installed=& $cli @codeArgs --list-extensions --show-versions
    $expected="$($pkg.publisher).$($pkg.name)@$($pkg.version)"
    if ($LASTEXITCODE -ne 0 -or $installed -notcontains $expected) {throw 'Installed extension version missing'}
    $dirs=@(Get-ChildItem -LiteralPath $extensions -Directory | Where-Object { $_.Name -like "$($pkg.publisher).$($pkg.name)-$($pkg.version)*" })
    if ($dirs.Count -ne 1) {throw 'Could not identify the installed extension'}
    $env:EXTENSION_PATH=$dirs[0].FullName
    Write-Host "Installed $expected"
    & node (Join-Path $PSScriptRoot 'test-host.cjs')
    if ($LASTEXITCODE -ne 0) {throw 'Installed host tests failed'}
} finally {
    $env:EXTENSION_PATH=$previous
    $target=(Resolve-Path -LiteralPath $testRoot).Path
    if ((Split-Path $target -Parent) -ne $parent -or (Split-Path $target -Leaf) -notmatch '^todo-tree-install-[a-f0-9]{32}$') {throw 'Unexpected test path'}
    Remove-Item -LiteralPath $target -Force -Recurse
}
