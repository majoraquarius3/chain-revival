# Run once per local dev session. Windows PowerShell 5.1 or PowerShell 7.
[CmdletBinding()]
param(
    [string] $GodotPath,
    [switch] $Once,
    [ValidateRange(1, 60)] [int] $PollSeconds = 3
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$build = Join-Path $root 'build'
$output = Join-Path $build 'web-local'
$pathFile = Join-Path $build '.dev-web-godot'
$stamp = Join-Path $build '.dev-web-source'
$required = @('index.html', 'index.js', 'index.wasm', 'index.pck')
$sourcePaths = @('project.godot', 'export_presets.cfg', 'assets', 'maps', 'scenes', 'scripts', 'web')
[void][IO.Directory]::CreateDirectory($build)

function Find-Godot {
    if ($GodotPath) {
        return (Resolve-Path -LiteralPath $GodotPath).Path
    }
    if ([IO.File]::Exists($pathFile)) {
        $saved = [IO.File]::ReadAllText($pathFile).Trim()
        if ([IO.File]::Exists($saved)) { return $saved }
    }
    $app = Get-Command godot, godot4 -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($app) { return $app.Path }

    $running = Get-Process 'Godot*' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path } | Select-Object -First 1
    if ($running) { return $running.Path }

    if ($env:OS -eq 'Windows_NT') {
        Write-Host 'One-time setup: select your installed Godot editor EXE, not the game EXE.'
        Add-Type -AssemblyName System.Windows.Forms
        $picker = New-Object System.Windows.Forms.OpenFileDialog
        try {
            $picker.Title = 'Select your Godot editor executable'
            $picker.Filter = 'Godot editor (Godot*.exe)|Godot*.exe|Programs (*.exe)|*.exe'
            if ($picker.ShowDialog() -eq 'OK') { return $picker.FileName }
        } finally {
            $picker.Dispose()
        }
    }
    throw 'Godot editor not selected. Run again or pass -GodotPath with the full path to the editor.'
}

function Get-SourceFingerprint {
    # Track edited, added, removed and pulled game files; ignore imports in
    # .godot, exports, Node, and the website. Metadata avoids re-reading art.
    $paths = & git -C $root -c core.quotePath=false ls-files --cached --others --exclude-standard -- @sourcePaths
    if ($LASTEXITCODE -ne 0) { throw 'Git could not list the game files.' }
    $data = New-Object Text.StringBuilder
    foreach ($path in $paths) {
        if ($path.StartsWith('scripts/tests/')) { continue }
        $file = [IO.FileInfo]::new((Join-Path $root $path))
        if ($file.Exists) {
            [void]$data.Append($path).Append('|').Append($file.Length).Append('|').Append($file.LastWriteTimeUtc.Ticks).AppendLine()
        }
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($data.ToString()))
        return [BitConverter]::ToString($digest)
    } finally {
        $sha.Dispose()
    }
}

function Test-Bundle([string] $directory) {
    foreach ($name in $required) {
        $file = [IO.FileInfo]::new((Join-Path $directory $name))
        if (-not $file.Exists -or $file.Length -eq 0) { return $false }
    }
    return $true
}

function Invoke-Godot([string] $arguments, [string] $log) {
    $proc = Start-Process -FilePath $godot -WorkingDirectory $root -ArgumentList "--headless --path . --log-file $log $arguments" -NoNewWindow -Wait -PassThru
    $fullLog = Join-Path $root $log
    if ($proc.ExitCode -ne 0 -or (
        [IO.File]::Exists($fullLog) -and
        (Select-String -LiteralPath $fullLog -Quiet -Pattern 'SCRIPT ERROR: (Parse|Compile) Error|ERROR: Failed to load script')
    )) {
        throw "Godot failed. See $log. On first use, install the Web export templates for your Godot version."
    }
}

function Write-Bundle([string] $fingerprint) {
    $tempName = '.dev-web-stage-' + [Guid]::NewGuid().ToString('N')
    $stage = Join-Path $build $tempName
    $backup = "$stage-last"
    [void][IO.Directory]::CreateDirectory($stage)
    try {
        Write-Host 'Building the browser game...'
        Invoke-Godot '--editor --import' 'build/dev-web-import.log'
        $exportArgs = '--export-release "Web Desktop" build/{0}/index.html' -f $tempName
        Invoke-Godot $exportArgs 'build/dev-web-export.log'
        if (-not (Test-Bundle $stage)) { throw 'Godot did not produce a complete Web Desktop bundle.' }
        if ((Get-SourceFingerprint) -ne $fingerprint) {
            Write-Host 'Game files changed during the build. Waiting for the next stable snapshot.'
            return $false
        }
        # Do not serve a mix of new and old files, and keep the working bundle
        # if the import, export, or replacement fails.
        if ([IO.Directory]::Exists($output)) { [IO.Directory]::Move($output, $backup) }
        try {
            [IO.Directory]::Move($stage, $output)
        } catch {
            if ([IO.Directory]::Exists($backup)) { [IO.Directory]::Move($backup, $output) }
            throw
        }
        [IO.File]::WriteAllText($stamp, $fingerprint)
        if ([IO.Directory]::Exists($backup)) { Remove-Item -LiteralPath $backup -Recurse -Force }
        Write-Host 'Web build ready. Refresh your local game tab.'
        return $true
    } finally {
        if ([IO.Directory]::Exists($stage)) { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
}

# A second copy could swap the same served directory while this one builds.
$lock = [IO.File]::Open((Join-Path $build '.dev-web-lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $godot = Find-Godot
    [IO.File]::WriteAllText($pathFile, $godot)
    $built = ''
    if ((Test-Bundle $output) -and [IO.File]::Exists($stamp)) {
        $built = [IO.File]::ReadAllText($stamp)
    }

    if ($Once) {
        while ($true) {
            $current = Get-SourceFingerprint
            if ($current -eq $built) { Write-Host 'Web build is already up to date.'; break }
            if (Write-Bundle $current) { break }
            Start-Sleep -Seconds $PollSeconds
        }
        return
    }

    Write-Host 'Watching Godot game files. Leave this window open; Ctrl+C stops the watcher.'
    $previous = ''
    $failed = ''
    while ($true) {
        $current = Get-SourceFingerprint
        # Wait for a quiet interval so a Git pull or batch of saves finishes.
        if ($current -eq $previous -and $current -ne $built -and $current -ne $failed) {
            try {
                if (Write-Bundle $current) { $built = $current }
            } catch {
                Write-Warning $_.Exception.Message
                Write-Host 'Keeping the last good build. Save a game file or restart this watcher to retry.'
                $failed = $current
            }
        }
        $previous = $current
        Start-Sleep -Seconds $PollSeconds
    }
} finally {
    $lock.Dispose()
}
