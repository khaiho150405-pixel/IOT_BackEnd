import { describe, expect, it } from 'vitest';
import * as shared from '../../../../backend/src/web/logs/labels';
import { ACTION_LABELS, DETAIL_TEXTS, INTENT_LABELS, actionText, detailText, intentText, messageText } from './labels';

describe('logs labels (one table of action codes)', () => {
  it('known codes: lamp, music, accounts, schedules, rules, device events', () => {
    expect(['led:on', 'led:off', 'led_on', 'led_off', 'music:play', 'auth:login', 'schedule:run', 'rule', 'connected', 'boot'].map(c => actionText(c)))
      .toEqual(['Bật đèn', 'Tắt đèn', 'Bật đèn', 'Tắt đèn', 'Phát nhạc', 'Đăng nhập', 'Lịch chạy', 'Luật chạy', 'ESP32 kết nối', 'ESP32 khởi động lại']
        .map(label => ({ label, known: true })));
  });

  it('alerts of the sensor monitor: raised and cleared, every kind; settings stays its own label', () => {
    expect(actionText('alert:humidity_high')).toEqual({ label: 'Cảnh báo độ ẩm cao', known: true });
    expect(actionText('alert:temperature_low:clear')).toEqual({ label: 'Hết cảnh báo nhiệt độ thấp', known: true });
    expect(actionText('humidity_low').label).toBe('Độ ẩm thấp');
    expect(actionText('alert:settings').label).toBe('Đổi ngưỡng cảnh báo');
  });

  it('unknown codes stay as they are, marked unknown ("Khác")', () => {
    expect(actionText('xyz:abc')).toEqual({ label: 'xyz:abc', known: false });
    expect(actionText('alert:smoke')).toEqual({ label: 'alert:smoke', known: false });
    expect(actionText('')).toEqual({ label: '', known: false });
  });

  it('message: the backend label is kept; a raw code as message gets this table', () => {
    expect(messageText({ message: 'Bật đèn', action: 'led:on' })).toEqual({ label: 'Bật đèn', known: true, raw: false });
    expect(messageText({ message: 'ESP32 mất kết nối', action: null }).label).toBe('ESP32 mất kết nối');
    expect(messageText({ message: 'alert:humidity_high', action: 'alert:humidity_high' })).toEqual({ label: 'Cảnh báo độ ẩm cao', known: true, raw: true });
    expect(messageText({ message: 'robot:dance', action: 'robot:dance' })).toEqual({ label: 'robot:dance', known: false, raw: true });
  });

  it('intents of the assistant (LG3): Vietnamese with "→"; an unknown intent stays, marked "Khác"', () => {
    expect(['led_on', 'led_off', 'music_play', 'music_stop', 'time', 'weather', 'environment', 'schedule', 'chat'].map(intentText))
      .toEqual(['Bật đèn', 'Tắt đèn', 'Phát nhạc', 'Dừng nhạc', 'Xem giờ, ngày', 'Xem thời tiết', 'Xem nhiệt độ, độ ẩm', 'Hẹn giờ, nhắc việc', 'Trò chuyện']);
    expect(detailText('Bật đèn giúp mình -> led_on')).toBe('Bật đèn giúp mình → Bật đèn');
    expect(detailText('mấy giờ rồi -> time req=r1')).toBe('mấy giờ rồi → Xem giờ, ngày req=r1');
    expect(detailText('nhảy đi -> dance')).toBe('nhảy đi → dance (Khác)');
  });

  it('English gateway messages in a detail (LG3): Vietnamese; applying twice or to Vietnamese text changes nothing', () => {
    expect(detailText('LED acknowledgement timed out')).toBe('ESP32 không xác nhận lệnh đèn (quá thời gian)');
    expect(detailText('giai-dieu: TRACK_NOT_FOUND req=x')).toBe('giai-dieu: Bài hát không có trong thư viện req=x');
    for (const text of ['ESP32 không xác nhận lệnh đèn (quá thời gian)', 'Bật đèn giúp mình → Bật đèn', 'Đăng nhập web', 'tôi muốn Stopped xem'])
      expect(detailText(text)).toBe(text);
    expect(actionText('alert:offline').label).toBe('Cảnh báo ESP32 ngoại tuyến');
  });

  it('this copy equals the shared table of the backend (API and CSV use that one)', () => {
    expect(ACTION_LABELS).toEqual(shared.ACTION_LABELS);
    expect(INTENT_LABELS).toEqual(shared.INTENT_LABELS);
    expect(DETAIL_TEXTS).toEqual(shared.DETAIL_TEXTS);
    const samples = ['LED acknowledgement timed out req=a', 'Bật đèn -> led_on', 'x -> spin', 'Thất bại: Device disconnected', 'version 2',
      'mã 1008 (sai giao thức): hello required', ...DETAIL_TEXTS.map(([en]) => en)];
    expect(samples.map(detailText)).toEqual(samples.map(text => shared.detailText(text)));
    const codes = [...shared.KNOWN_ACTION_CODES, 'robot:dance', 'alert:smoke'];
    expect(codes.map(code => actionText(code).known ? actionText(code).label : null)).toEqual(codes.map(shared.actionLabel));
  });
});
