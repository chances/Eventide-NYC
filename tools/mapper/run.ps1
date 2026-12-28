$ErrorActionPreference = "Stop"

$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
$deno = Get-Command deno -ErrorAction SilentlyContinue
if ($deno) {
  & $deno.Source task mapper
} else {
  & (Join-Path $env:USERPROFILE ".deno\bin\deno.exe") task mapper
}
exit $LASTEXITCODE
