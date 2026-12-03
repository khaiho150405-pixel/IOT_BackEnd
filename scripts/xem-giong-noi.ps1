# Follows the newest backend log (the supervisor writes backend\logs\backend-<time>.log per start)
# and switches to the new file when the backend restarts. -LogPath pins one file instead.
param([string]$LogPath = '')
$logDir = Join-Path $PSScriptRoot '..\backend\logs'
function Get-NewestLog {
  if ($LogPath) { return $LogPath }
  Get-ChildItem -LiteralPath $logDir -Filter 'backend-*.log' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -notlike '*.err.log' } | Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'AIoT | Nhận dạng giọng nói'

$current = Get-NewestLog
if (-not $current -or -not (Test-Path -LiteralPath $current -PathType Leaf)) {
  Write-Host "Chưa có nhật ký backend trong $logDir (hãy chạy Khoi-dong-AIoT.bat trước)" -ForegroundColor Red
  exit 1
}

Write-Host 'AIoT | Nhận dạng giọng nói trực tiếp' -ForegroundColor Cyan
Write-Host 'Nói “Trợ lý ơi, nhiệt độ phòng bao nhiêu?” rồi ngừng một nhịp.'
Write-Host 'Nhấn Ctrl+C để ngừng xem.'
Write-Host ''

function Show-Line([string]$line) {
  $time = Get-Date -Format 'HH:mm:ss'
  switch -Regex ($line) {
    'Device hello accepted:' {
      Write-Host "[$time] ESP32 đã kết nối" -ForegroundColor Yellow
    }
    'Voice capture: duration=(\d+)ms rms=(\d+) peak=(\d+)' {
      $clip = if ([int]$Matches[3] -ge 32767) { ' | Chạm ngưỡng âm lượng' } else { '' }
      Write-Host "[$time] THU ÂM  $($Matches[1]) ms | RMS $($Matches[2]) | đỉnh $($Matches[3])$clip" -ForegroundColor Gray
    }
    'Local ASR completed \([^,]+, (\d+) ms, lang=([^,)]+)[^)]*\): "(.*)"$' {
      if ($Matches[3]) {
        Write-Host "[$time] NGHE RA  $($Matches[3])  [$($Matches[2]), $($Matches[1]) ms]" -ForegroundColor Green
      } else {
        Write-Host "[$time] NGHE RA  không có câu rõ ràng" -ForegroundColor DarkYellow
      }
    }
    'Wake word not heard:[^"]*(?:"(.*)")?$' {
      $heard = if ($Matches[1]) { "  (nghe ra: $($Matches[1]))" } else { '' }
      Write-Host "[$time] BỎ QUA  chưa nhận ra tên gọi$heard" -ForegroundColor DarkYellow
    }
    'Low ASR confidence ([\d.]+) < ([\d.]+)' {
      Write-Host "[$time] NHẬN DẠNG CHƯA CHẮC  $($Matches[1]) < $($Matches[2])" -ForegroundColor DarkYellow
    }
    '\[AI Decision\] Transcript: ".*" \| Intent: "(.*?)" \| Reply: "(.*)"$' {
      Write-Host "[$time] TRẢ LỜI  $($Matches[2])  [$($Matches[1])]" -ForegroundColor Cyan
    }
    '\[Timer\] (\w+) due for [A-Za-z0-9:_-]+: (.*)$' {
      Write-Host "[$time] HẸN GIỜ  $($Matches[2])  [$($Matches[1])]" -ForegroundColor Magenta
    }
    '\[TTS\] (Piper vi-VN ok|Edge-TTS ok|Windows vi-VN ok)' {
      Write-Host "[$time] GIỌNG ĐỌC  $($Matches[1])" -ForegroundColor DarkCyan
    }
    'Voice latency: audio=(\d+)ms' {
      Write-Host "[$time] GỬI XUỐNG LOA  sau $($Matches[1]) ms" -ForegroundColor Cyan
      Write-Host ''
    }
    'WebSocket closed for|Turn failed:|Voice turn timed out:|TTS slow/failed:' {
      Write-Host "[$time] CẢNH BÁO  $line" -ForegroundColor Red
    }
  }
}

Write-Host "Đang theo dõi: $current" -ForegroundColor DarkGray
$position = [Math]::Max(0, (Get-Item -LiteralPath $current).Length - 20000)
while ($true) {
  $newest = Get-NewestLog
  if ($newest -and $newest -ne $current) {
    $current = $newest; $position = 0
    Write-Host '--- backend vừa khởi động lại ---' -ForegroundColor Yellow
  }
  $size = (Get-Item -LiteralPath $current -ErrorAction SilentlyContinue).Length
  if ($size -lt $position) { $position = 0 }
  if ($size -gt $position) {
    $stream = [IO.File]::Open($current, 'Open', 'Read', 'ReadWrite')
    try {
      $null = $stream.Seek($position, 'Begin')
      $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::UTF8)
      while ($null -ne ($line = $reader.ReadLine())) { Show-Line $line }
      $position = $stream.Position
    } finally { $stream.Dispose() }
  }
  Start-Sleep -Milliseconds 300
}
