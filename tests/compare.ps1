param([switch]$ControlOnly)
$ErrorActionPreference = 'Stop'
$craft = 'C:/Program Files/Craft Anything/craft-anything-cli.exe'
if (!(Test-Path -LiteralPath $craft)) { $craft = (Get-Command craft-anything-cli -ErrorAction Stop).Source }
$dir = (Resolve-Path "$PSScriptRoot/../reports/frontend").Path
$project = Join-Path (Resolve-Path "$PSScriptRoot/..").Path 'forge-assets.cany'
$refs = Get-ChildItem "$PSScriptRoot/../../FORGE-Orca/references/*.png" | Sort-Object Name
if ($refs.Count -ne 5) {throw 'Five reference PNGs required'}
function Compare-ForgeView([string]$before,[string]$after,[string]$name){
 $request = @{before=@{path=$before};after=@{path=$after};common_area=$true;tolerance=16}
 $json = $request | ConvertTo-Json -Compress -Depth 5 | & $craft --project $project web-pixels-compare --json -
 if ($LASTEXITCODE -ne 0) {throw "Craft comparison failed for $name"}
 [IO.File]::WriteAllText("$dir/$name.json",($json -join [Environment]::NewLine))
 $r=($json | ConvertFrom-Json).result
 if (!$r.comparable -or $r.sizes.before.width -ne $r.sizes.after.width -or $r.sizes.before.height -ne $r.sizes.after.height){throw "Mismatched dimensions for $name"}
 Write-Host "$name  differing pixels $($r.differing_pixels)  similarity $($r.perceptual_similarity)"
 if ($name -eq 'control' -and !$r.identical){throw 'Control mismatch'}
}
Compare-ForgeView $refs[0].FullName $refs[0].FullName control
if (!$ControlOnly) {
 foreach ($ref in $refs) { Compare-ForgeView $ref.FullName (Resolve-Path "$dir/$($ref.Name)").Path $ref.BaseName }
}
