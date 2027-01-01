param([Parameter(Mandatory=$true)][string]$Root, [switch]$KeepLocalLauncher)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$manifest = Get-Content -LiteralPath (Join-Path $Root 'client-files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (!$manifest.version -or $manifest.version -ne (Get-Content -LiteralPath (Join-Path $Root 'VERSION') -Raw).Trim()) { throw '客户端版本与文件清单不符。' }
$required = @('web/dist/index.html','canvas-agent/dist/index.js','web/local/server.mjs','web/local/remake-worker.mjs','Start-InfiniteCanvas.ps1','tools/complete-client-migration.ps1')
$names = $manifest.files.PSObject.Properties.Name
foreach ($name in $required) {
    if ($name -notin $names) { throw "客户端文件清单缺少 $name" }
}
foreach ($entry in $manifest.files.PSObject.Properties) {
    $name = $entry.Name
    # 旧更新器保留本机的 update.cmd，解压包本身仍然全量校验。
    if ($KeepLocalLauncher -and $name -eq 'update.cmd') { continue }
    if ($name -match '(^/|:|\\|(^|/)\.\.?(/|$))') { throw '文件清单包含无效路径' }
    $path = [IO.Path]::GetFullPath([IO.Path]::Combine($Root, $name))
    if (!$path.StartsWith($Root + '\',[StringComparison]::OrdinalIgnoreCase) -or ![IO.File]::Exists($path)) { throw "客户端缺少 $name" }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $entry.Value) { throw "客户端文件校验不符，请重新下载官方包。文件 $name" }
}
