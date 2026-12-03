import type { ApiError } from '../../api/errors';
import type { CommandState } from '../../api/http';

/** One sentence per outcome: busy, offline, no ACK in time and the rest never share a text. */
export function commandMessage(state: CommandState | null, error: ApiError | null | undefined, what = 'lệnh'): string | null {
  switch (state) {
    case 'not-sent': return `Chưa gửi: mất kết nối tới máy chủ. ${capitalize(what)} không tự gửi lại, hãy bấm lại khi đã có kết nối.`;
    case 'unconfirmed':
      return error?.code === 'ACK_TIMEOUT'
        ? `ESP32 chưa xác nhận ${what} trong thời hạn. Có thể ${what} đã chạy: kiểm tra lại trạng thái trước khi gửi lại.`
        : `Đã gửi ${what} nhưng chưa nhận được phản hồi. Kiểm tra lại trạng thái trước khi gửi lại.`;
    case 'failed':
      if (!error) return 'Lỗi không rõ.';
      if (error.code === 'DEVICE_BUSY') return `ESP32 đang bận (giọng nói hoặc phát nhạc): ${what} chưa chạy. Thử lại sau giây lát.`;
      if (error.code === 'DEVICE_OFFLINE') return `ESP32 đang ngoại tuyến: ${what} chưa chạy.`;
      return error.userMessage;
    default: return null;
  }
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
