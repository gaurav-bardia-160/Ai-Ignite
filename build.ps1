param([Parameter(Mandatory = $true)] [string] $Destination)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem

$staging = New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot 'build') -Force
$archive = Join-Path $staging.FullName 'assets.zip'
$iconPath = Join-Path $staging.FullName 'relay.ico'
if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
[System.IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $PSScriptRoot 'dist'), $archive, 'Optimal', $false)

$bitmap = [Drawing.Bitmap]::new(32, 32)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$font = [Drawing.Font]::new('Segoe UI', 17, [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Point)
$format = [Drawing.StringFormat]::new()
try {
    $graphics.Clear([Drawing.Color]::FromArgb(12, 106, 95))
    $graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $format.Alignment = [Drawing.StringAlignment]::Center
    $format.LineAlignment = [Drawing.StringAlignment]::Center
    $graphics.DrawString('R', $font, [Drawing.Brushes]::White, [Drawing.RectangleF]::new(0, 0, 32, 31), $format)
    $icon = [Drawing.Icon]::FromHandle($bitmap.GetHicon())
    $target = [IO.File]::Create($iconPath)
    try { $icon.Save($target) } finally { $target.Dispose(); $icon.Dispose() }
} finally { $format.Dispose(); $font.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }

$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
if (-not (Test-Path -LiteralPath (Join-Path $framework 'csc.exe'))) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework/v4.0.30319'
}
$launcher = Join-Path $PSScriptRoot 'Relay.cs'
& (Join-Path $framework 'csc.exe') /nologo /target:winexe /platform:anycpu /optimize+ "/out:$Destination" "/win32icon:$iconPath" "/resource:$archive,RelayAssets.zip" /r:System.IO.Compression.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll $launcher
if ($LASTEXITCODE -ne 0) { throw 'Relay compilation failed.' }
Get-Item -LiteralPath $Destination
