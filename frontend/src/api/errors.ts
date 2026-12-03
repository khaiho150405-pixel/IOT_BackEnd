/** Stable error codes from PLAN 3.2, plus NETWORK and UNKNOWN which exist only on the client. */
export type ErrorCode =
  | 'DEVICE_OFFLINE' | 'DEVICE_BUSY' | 'TURN_FAILED' | 'ACK_TIMEOUT' | 'DEPENDENCY_UNAVAILABLE'
  | 'VERSION_CONFLICT' | 'REQUEST_IN_PROGRESS' | 'VALIDATION' | 'UNAUTHENTICATED' | 'FORBIDDEN'
  | 'RATE_LIMITED' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL' | 'NETWORK' | 'UNKNOWN';

const CODES: readonly ErrorCode[] = [
  'DEVICE_OFFLINE', 'DEVICE_BUSY', 'TURN_FAILED', 'ACK_TIMEOUT', 'DEPENDENCY_UNAVAILABLE',
  'VERSION_CONFLICT', 'REQUEST_IN_PROGRESS', 'VALIDATION', 'UNAUTHENTICATED', 'FORBIDDEN', 'RATE_LIMITED',
  'NOT_FOUND', 'CONFLICT', 'INTERNAL',
];

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status = 0,
    readonly dependency?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Vietnamese text for the user. */
  get userMessage(): string {
    return describeError(this);
  }
}

/** Status → code for the two old pages' endpoints, which send no `code` yet. */
const BY_STATUS: Record<number, ErrorCode> = {
  400: 'VALIDATION', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'DEVICE_OFFLINE',
  409: 'DEVICE_BUSY', 429: 'RATE_LIMITED', 502: 'TURN_FAILED', 503: 'DEPENDENCY_UNAVAILABLE', 504: 'ACK_TIMEOUT',
};

/** Builds an ApiError from an HTTP status and the (already parsed) response body. */
export function mapError(status: number, body: unknown): ApiError {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawMessage = Array.isArray(record.message) ? record.message.join('; ') : record.message;
  const message = typeof rawMessage === 'string' && rawMessage ? rawMessage : `HTTP ${status}`;
  const declared = CODES.find(code => code === record.code);
  const code = declared ?? BY_STATUS[status] ?? 'UNKNOWN';
  const dependency = typeof record.dependency === 'string' ? record.dependency : undefined;
  return new ApiError(code, message, status, dependency);
}

const DEPENDENCY_NAMES: Record<string, string> = {
  ollama: 'Ollama', bridge: 'cầu nối giọng nói', gemini: 'Gemini', tts: 'giọng đọc',
};

const hasServerText = (error: ApiError) => !error.message.startsWith('HTTP ');

export function describeError(error: ApiError): string {
  switch (error.code) {
    case 'DEVICE_OFFLINE': return 'ESP32 đang ngoại tuyến.';
    case 'DEVICE_BUSY': return 'ESP32 đang bận xử lý lượt khác. Thử lại sau giây lát.';
    case 'TURN_FAILED': return 'Trợ lý chưa xử lý được câu này. Thử lại sau.';
    case 'ACK_TIMEOUT': return 'ESP32 chưa xác nhận lệnh trong thời hạn.';
    case 'DEPENDENCY_UNAVAILABLE':
      return `Dịch vụ ${DEPENDENCY_NAMES[error.dependency ?? ''] ?? 'phụ trợ'} chưa sẵn sàng.`;
    case 'VERSION_CONFLICT': return 'Dữ liệu đã được sửa ở nơi khác. Tải lại rồi thử lại.';
    case 'REQUEST_IN_PROGRESS': return 'Lệnh trước đó vẫn đang chạy.';
    case 'VALIDATION': return hasServerText(error) ? error.message : 'Dữ liệu chưa hợp lệ.';
    case 'UNAUTHENTICATED': return hasServerText(error) ? error.message : 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.';
    case 'FORBIDDEN': return 'Tài khoản này không có quyền thực hiện thao tác.';
    case 'RATE_LIMITED': return hasServerText(error) ? error.message : 'Quá nhiều lần thử. Đợi một lúc rồi thử lại.';
    case 'NOT_FOUND': return hasServerText(error) ? error.message : 'Không tìm thấy mục này.';
    case 'CONFLICT': return hasServerText(error) ? error.message : 'Yêu cầu bị xung đột với trạng thái hiện tại.';
    case 'INTERNAL': return hasServerText(error) ? error.message : 'Máy chủ gặp lỗi. Thử lại sau.';
    case 'NETWORK': return 'Không kết nối được máy chủ.';
    default: return 'Đã có lỗi không xác định.';
  }
}
