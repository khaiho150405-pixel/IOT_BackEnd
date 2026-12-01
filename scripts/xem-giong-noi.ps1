# Live view: every time you speak into the mic -> recognised text -> AI reply.
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\xem-giong-noi.ps1
# Reads the backend logs (backend\.cache\iot-server.*.log); stop with Ctrl+C.
# (ASCII-only source: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
param([string]$LogDir = (Join-Path $PSScriptRoot '..\backend\.cache'))

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8
$stdout = Join-Path $LogDir 'iot-server.stdout.log'
$stderr = Join-Path $LogDir 'iot-server.stderr.log'
if (!(Test-Path $stdout)) { Write-Host "Chua thay log backend: $stdout" -ForegroundColor Red; exit 1 }

Write-Host '=== Dang nghe log giong noi (Ctrl+C de dung) ===' -ForegroundColor Yellow
Write-Host 'Noi vao mic: dong XANH LA = may nghe ra chu gi, dong XANH DUONG = AI tra loi.' -ForegroundColor Yellow
Write-Host ''

function Show-Line([string]$line) {
  $time = Get-Date -Format 'HH:mm:ss'
  if ($line -match 'Voice capture: duration=(\d+)ms rms=(\d+) peak=(\d+)') {
    Write-Host "[$time] Thu am $([math]::Round($Matches[1] / 1000, 1)) s (do lon rms=$($Matches[2]), peak=$($Matches[3]))" -ForegroundColor DarkGray
  } elseif ($line -match 'Local ASR completed \(\w+, (\d+) ms[^)]*\): "(.*)"$') {
    if ($Matches[2]) { Write-Host "[$time] NGHE DUOC: `"$($Matches[2])`"  ($($Matches[1]) ms)" -ForegroundColor Green }
    else { Write-Host "[$time] NGHE DUOC: (khong co chu - tieng on/khong ro)  ($($Matches[1]) ms)" -ForegroundColor DarkYellow }
  } elseif ($line -match 'Low ASR confidence ([\d.]+) < ([\d.]+)') {
    Write-Host "[$time] Do tin cay thap ($($Matches[1]) < $($Matches[2])) -> se hoi lai" -ForegroundColor DarkYellow
  } elseif ($line -match '\[AI Decision\] Transcript: ".*" \| Intent: "(.*?)" \| Reply: "(.*)"$') {
    Write-Host "[$time] AI ($($Matches[1])): $($Matches[2])" -ForegroundColor Cyan
  } elseif ($line -match 'Voice latency: text=(\d+)ms') {
    Write-Host "[$time] Co chu tra loi sau $([math]::Round($Matches[1] / 1000, 1)) s" -ForegroundColor DarkGray
  } elseif ($line -match 'Voice latency: audio=(\d+)ms') {
    Write-Host "[$time] Loa bat dau noi sau $([math]::Round($Matches[1] / 1000, 1)) s" -ForegroundColor DarkGray
    Write-Host ''
  } elseif ($line -match '\[Wake\] ignored \(no wake word\): "(.*)"$') {
    Write-Host "[$time] BO QUA (chua goi tu danh thuc): `"$($Matches[1])`"" -ForegroundColor DarkGray
  } elseif ($line -match '\[Timer\] (\w+) due for [^:]+: (.*)$') {
    Write-Host "[$time] HEN GIO ($($Matches[1])): $($Matches[2])" -ForegroundColor Magenta
  } elseif ($line -match 'Turn failed|timed out|bad request|request failed|WebSocket closed|rebooted') {
    Write-Host "[$time] LOI: $line" -ForegroundColor Red
  } elseif ($line -match 'Device hello accepted') {
    Write-Host "[$time] ESP32 da ket noi" -ForegroundColor Yellow
  }
}

# Follow both logs from their current end; reopen when the backend restarts (file truncated).
$files = @{ $stdout = (Get-Item $stdout).Length; $stderr = $(if (Test-Path $stderr) { (Get-Item $stderr).Length } else { 0 }) }
while ($true) {
  foreach ($path in @($files.Keys)) {
    if (!(Test-Path $path)) { continue }
    $size = (Get-Item $path).Length
    if ($size -lt $files[$path]) { $files[$path] = 0; Write-Host '--- backend vua khoi dong lai ---' -ForegroundColor Yellow }
    if ($size -gt $files[$path]) {
      $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
      try {
        $stream.Seek($files[$path], 'Begin') | Out-Null
        $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)
        while ($null -ne ($line = $reader.ReadLine())) { Show-Line $line }
        $files[$path] = $stream.Position
      } finally { $stream.Dispose() }
    }
  }
  Start-Sleep -Milliseconds 300
}
