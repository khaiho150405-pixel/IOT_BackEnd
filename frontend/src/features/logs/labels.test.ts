import { describe, expect, it } from 'vitest';
import { actionText, messageText } from './labels';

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
});
