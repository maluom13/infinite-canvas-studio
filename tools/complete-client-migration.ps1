param([Parameter(Mandatory=$true)][string]$Root)

# 完整启动客户端之后才执行。只收纳旧版本清单里内容未改变的源码，不扫描用户目录。
$ErrorActionPreference = 'Stop'
function Test-PlainDirectory([string]$Directory) {
    for ($dir = [IO.DirectoryInfo]::new($Directory); $null -ne $dir; $dir = $dir.Parent) {
        if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
        $git = [IO.Path]::Combine($dir.FullName, '.git')
        if ([IO.Directory]::Exists($git) -or [IO.File]::Exists($git)) { return $false }
    }
    return $true
}
function Test-OldSource([string]$Path) {
    if (![IO.File]::Exists($Path) -or !$Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    $flags = [IO.FileAttributes]::ReparsePoint -bor [IO.FileAttributes]::ReadOnly -bor [IO.FileAttributes]::System
    if ([IO.File]::GetAttributes($Path) -band $flags) { return $false }
    return Test-PlainDirectory ([IO.Path]::GetDirectoryName($Path))
}
function Get-StreamDigest([IO.Stream]$Stream) {
    return [BitConverter]::ToString($sha.ComputeHash($Stream)).Replace('-', '')
}

$sha = $null
$file = $null
try {
    $Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
    if ($Root -notmatch '^[a-z]:\\.+' -or [IO.Path]::Combine($Root, 'tools') -ne $PSScriptRoot) { return }
    if (!(Test-PlainDirectory $PSScriptRoot)) { return }
    foreach ($part in @('web\local\server.mjs', 'web\dist\index.html', 'canvas-agent\dist\index.js')) {
        if (![IO.File]::Exists([IO.Path]::Combine($Root, $part))) { return }
    }
    $logs = [IO.Path]::Combine($Root, 'logs')
    if ([IO.Directory]::Exists($logs) -and !(Test-PlainDirectory $logs)) { return }
    $prefix = $Root + '\'
    $manifest = [IO.Path]::Combine($PSScriptRoot, 'legacy-v0.24.65.sha256')
    if (!(Test-OldSource $manifest)) { return }
    $text = [IO.File]::ReadAllText($manifest).Replace("`r`n", "`n")
    $sha = [Security.Cryptography.SHA256]::Create()
    $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text))).Replace('-', '')
    if ($digest -ne '1a57ecae44d4f3f28f73ea5770d60d4ac174595dbbedfc8c133f1bc0933cfe4a') {
        Write-Warning '旧版清单校验失败，已保留原文件。'
        return
    }

    $sources = @{}
    $archive = $null
    try {
        foreach ($line in $text.TrimEnd().Split("`n")) {
            $lf, $crlf, $name = $line.Split(' ')
            $path = [IO.Path]::GetFullPath([IO.Path]::Combine($Root, $name))
            if (!(Test-OldSource $path)) { continue }
            try { $inputFile = [IO.File]::OpenRead($path) } catch { continue }
            try {
                $hash = Get-StreamDigest $inputFile
                if ($hash -ne $lf -and $hash -ne $crlf) { continue }
                if (!$archive) {
                    Add-Type -AssemblyName System.IO.Compression
                    [void][IO.Directory]::CreateDirectory($logs)
                    if (!(Test-PlainDirectory $logs)) { return }
                    $backup = [IO.Path]::Combine($logs, 'legacy-v0.24.65-' + [Guid]::NewGuid().ToString('N') + '.zip')
                    $file = [IO.File]::Open($backup, 'CreateNew', 'ReadWrite', 'None')
                    $archive = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Create, $true)
                }
                $entry = $archive.CreateEntry($name, [IO.Compression.CompressionLevel]::Fastest).Open()
                try { $inputFile.Position = 0; $inputFile.CopyTo($entry) } finally { $entry.Dispose() }
                $sources[$name] = @{ path = $path; hash = $hash }
            } finally { $inputFile.Dispose() }
        }
    } finally { if ($archive) { $archive.Dispose() } }
    if (!$file) { return }
    $file.Flush($true)
    $file.Position = 0
    $check = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Read, $true)
    try {
        foreach ($name in $sources.Keys) {
            $stream = $check.GetEntry($name).Open()
            try {
                if ((Get-StreamDigest $stream) -ne $sources[$name].hash) { throw '备份校验失败' }
            } finally { $stream.Dispose() }
        }
    } finally { $check.Dispose() }

    # 到此已落盘并核对整份备份。再次检查路径和字节，关闭写入共享，跳过被占用或后来修改的文件。
    $count = 0
    foreach ($source in $sources.Values) {
        try {
            if (!(Test-OldSource $source.path)) { continue }
            $guard = [IO.File]::Open($source.path, 'Open', 'Read', 'Delete')
            try {
                if ((Get-StreamDigest $guard) -ne $source.hash) { continue }
                [IO.File]::Delete($source.path)
                $count++
            } finally { $guard.Dispose() }
        } catch { continue }
    }
    Write-Host "已归档 $count 个旧版程序文件，备份保存在 $backup"
} catch {
    Write-Warning "旧版文件归档未完成，不影响使用画布。$($_.Exception.Message)"
} finally {
    if ($file) { $file.Dispose() }
    if ($sha) { $sha.Dispose() }
}
