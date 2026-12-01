param([string]$LogPath = (Join-Path $PSScriptRoot '..\backend\.cache\iot-voice-live.log'))

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Host.UI.RawUI.WindowTitle = 'AIoT | Nhận dạng giọng nói'

if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) {
  Write-Host "Chưa có nhật ký thoại tại $LogPath" -ForegroundColor Red
  exit 1
}

Write-Host 'AIoT | Nhận dạng giọng nói trực tiếp' -ForegroundColor Cyan
Write-Host 'Nói “Trợ lý ơi, nhiệt độ phòng bao nhiêu?” rồi ngừng một nhịp.'
Write-Host 'Nhấn Ctrl+C để ngừng xem.'
Write-Host ''

Get-Content -LiteralPath $LogPath -Encoding UTF8 -Tail 100 -Wait | ForEach-Object {
  $time = Get-Date -Format 'HH:mm:ss'
  switch -Regex ($_) {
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
    'Wake word not heard:' {
      Write-Host "[$time] BỎ QUA  chưa nhận ra tên gọi" -ForegroundColor DarkYellow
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
      Write-Host "[$time] CẢNH BÁO  $_" -ForegroundColor Red
    }
  }
}
