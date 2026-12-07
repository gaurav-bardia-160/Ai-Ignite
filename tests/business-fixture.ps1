$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression

$worksheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
$officeNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
$relationNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
$shared = 'Transaction ID','Invoice Reference','Payee','Paid Amount','Payment Status','XFER-871','BL-792','Dune Fasteners','Settled','XFER-872','Purchase Order','Customer','SKU','Quantity','PO-DUNE-12','Dune Ventures','CASE-12'

function New-Sheet([object[]] $Rows) {
    $sheet = [Text.StringBuilder]::new()
    [void] $sheet.Append("<worksheet xmlns='$worksheetNs'><sheetData>")
    for ($r = 0; $r -lt $Rows.Count; $r++) {
        [void] $sheet.Append("<row r='$($r + 1)'>")
        for ($c = 0; $c -lt $Rows[$r].Count; $c++) {
            $value = $Rows[$r][$c]
            $address = "$( [char](65 + $c) )$($r + 1)"
            if ($value -is [string]) { [void] $sheet.Append("<c r='$address' t='s'><v>$([array]::IndexOf($shared, $value))</v></c>") }
            else { [void] $sheet.Append("<c r='$address'><v>$($value.ToString([Globalization.CultureInfo]::InvariantCulture))</v></c>") }
        }
        [void] $sheet.Append('</row>')
    }
    [void] $sheet.Append('</sheetData></worksheet>')
    $sheet.ToString()
}

$contents = [ordered]@{
    '[Content_Types].xml' = "<Types xmlns='http://schemas.openxmlformats.org/package/2006/content-types'><Default Extension='rels' ContentType='application/vnd.openxmlformats-package.relationships+xml'/><Default Extension='xml' ContentType='application/xml'/><Override PartName='/xl/workbook.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'/><Override PartName='/xl/worksheets/sheet1.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'/><Override PartName='/xl/worksheets/sheet2.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'/><Override PartName='/xl/sharedStrings.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml'/></Types>"
    '_rels/.rels' = "<Relationships xmlns='$relationNs'><Relationship Id='rId1' Type='$officeNs/officeDocument' Target='xl/workbook.xml'/></Relationships>"
    'xl/workbook.xml' = "<workbook xmlns='$worksheetNs' xmlns:r='$officeNs'><sheets><sheet name='Transfers' sheetId='1' r:id='rId1'/><sheet name='Customer Orders' sheetId='2' r:id='rId2'/></sheets></workbook>"
    'xl/_rels/workbook.xml.rels' = "<Relationships xmlns='$relationNs'><Relationship Id='rId1' Type='$officeNs/worksheet' Target='worksheets/sheet1.xml'/><Relationship Id='rId2' Type='$officeNs/worksheet' Target='/xl/worksheets/sheet2.xml'/><Relationship Id='rId3' Type='$officeNs/sharedStrings' Target='sharedStrings.xml'/></Relationships>"
    'xl/sharedStrings.xml' = "<sst xmlns='$worksheetNs'>" + (($shared | ForEach-Object { "<si><t>$_</t></si>" }) -join '') + '</sst>'
    'xl/worksheets/sheet1.xml' = New-Sheet @(,($shared[0..4]) + ,@('XFER-871','BL-792','Dune Fasteners',760.47,'Settled') + ,@('XFER-872','BL-792','Dune Fasteners',760.47,'Settled'))
    'xl/worksheets/sheet2.xml' = New-Sheet @(,($shared[10..13]) + ,@('PO-DUNE-12','Dune Ventures','CASE-12',2))
}

$stream = [IO.File]::Create((Join-Path $PSScriptRoot 'business-unseen.xlsx'))
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, 'Create')
    try {
        foreach ($item in $contents.GetEnumerator()) {
            $entry = $archive.CreateEntry($item.Key, 'Optimal')
            $writer = [IO.StreamWriter]::new($entry.Open(), [Text.UTF8Encoding]::new($false))
            try { $writer.Write([string]$item.Value) } finally { $writer.Dispose() }
        }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
