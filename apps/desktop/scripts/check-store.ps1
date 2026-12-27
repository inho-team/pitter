# Read the finished AppX directly. Do not install, register or sign it.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$desktop = Split-Path $PSScriptRoot
$version = (Get-Content "$desktop/../../version.json" -Raw | ConvertFrom-Json).version
$desktopVersion = (Get-Content "$desktop/package.json" -Raw | ConvertFrom-Json).version
if ($version -cnotmatch '^\d+\.\d+\.\d+$' -or $version -cne $desktopVersion) {
    throw "Expected stable desktop version $version, got $desktopVersion"
}
$package = [IO.Compression.ZipFile]::OpenRead("$desktop/dist/store/pitter-win-store-validation-x64.appx")
try {
    $reader = [IO.StreamReader]::new($package.GetEntry('AppxManifest.xml').Open())
    try { [xml]$manifest = $reader.ReadToEnd() } finally { $reader.Dispose() }
    $identity = $manifest.Package.Identity
    if ($identity.GetAttribute('Name') -cne 'Pitter.Validation' -or $identity.Publisher -cne 'CN=ms' -or
        $identity.ProcessorArchitecture -cne 'x64' -or $identity.Version -cne "$version.0") {
        throw "Unexpected validation identity. Expected Pitter.Validation x64 $version.0, got $($identity.OuterXml)"
    }
    $app = $manifest.Package.Applications.Application
    if ($app.Id -cne 'Pitter' -or $app.EntryPoint -cne 'Windows.FullTrustApplication' -or
        $app.Executable -cne 'app\Pitter.exe') { throw 'Unexpected AppX entry point' }
    $caps = $manifest.Package.Capabilities.ChildNodes
    if ($caps.Count -ne 1 -or $caps[0].GetAttribute('Name') -cne 'runFullTrust' -or
        $caps[0].NamespaceURI -cne 'http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities') {
        throw 'Expected only restricted runFullTrust'
    }
    $files = $package.Entries.FullName -replace '\\', '/'
    foreach ($file in @('app/Pitter.exe', 'app/resources/app.asar', 'app/resources/assets/connect.html',
        'app/resources/assets/tray.png', 'assets/StoreLogo.png', 'assets/Square150x150Logo.png',
        'assets/Square44x44Logo.png', 'assets/Wide310x150Logo.png')) {
        if ($files -cnotcontains $file) { throw "Missing $file" }
    }
    if ($files -contains 'AppxSignature.p7x' -or $files -match '^app/resources/(cli|daemon|node|scrcpy|video)/') {
        throw 'Unexpected signature or local host resources in the validation package'
    }
    Write-Host "Checked unsigned Pitter.Validation x64 $version.0. Do not submit this artifact."
} finally {
    $package.Dispose()
}
