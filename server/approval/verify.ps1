param([string]$SdkDirectory = "$HOME/.nuget/packages/microsoft.crmsdk.coreassemblies/9.0.2.60/lib/net462")
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$out = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
$refs = foreach ($name in @('Microsoft.Xrm.Sdk.dll', 'Microsoft.Crm.Sdk.Proxy.dll')) {
    Copy-Item -LiteralPath (Join-Path $SdkDirectory $name) -Destination $out.FullName
    "/reference:$(Join-Path $out.FullName $name)"
}
$runner = Join-Path $out.FullName 'Verify.exe'
& $compiler /nologo /warnaserror /codepage:65001 /target:exe "/out:$runner" @refs (Join-Path $PSScriptRoot 'Test.cs') (Join-Path $PSScriptRoot 'Approval.cs')
if ($LASTEXITCODE) { throw 'Compilation failed' }
& $runner
if ($LASTEXITCODE) { throw 'Approval checks failed' }
