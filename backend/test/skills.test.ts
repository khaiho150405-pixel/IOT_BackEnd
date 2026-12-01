import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import {
  isBriefingRequest, ledStyleReply, parseLedStyle, parseSchedule, spokenDuration, stripWakeWord, temperatureColor, vietnameseNumber,
} from '../src/aiot/skills';
import { WorldInfo } from '../src/aiot/world';
import { DueEvent, TimerStore } from '../src/aiot/timers';
import { AiotService, Decision, DecisionValue } from '../src/aiot/aiot.service';
import { AiotGateway } from '../src/aiot/aiot.gateway';
import { HistoryStore } from '../src/aiot/history';

// 2026-11-19T08:33Z is 15:33 on Thursday 19/11/2026 in Asia/Ho_Chi_Minh (+07, no DST).
const AFTERNOON = new Date('2026-11-19T08:33:00Z');
const WORLD_ENV = ['ASSISTANT_TIMEZONE', 'WEATHER_LAT', 'WEATHER_LON', 'WEATHER_PLACE', 'WEATHER_CITY',
  'WEATHER_CACHE_MS', 'WEATHER_TIMEOUT_MS'];
const signal = () => new AbortController().signal;

/** Saves and clears the given variables (a developer .env must not leak in), restores them after the test. */
function cleanEnv(t: any, names: string[]) {
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  t.after(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  });
}
function quiet(t: any) {
  const { log, warn, error } = console;
  console.log = () => {}; console.warn = () => {}; console.error = () => {};
  t.after(() => { console.log = log; console.warn = warn; console.error = error; });
}
async function until(check: () => boolean, timeout = 6000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Timed out');
    await sleep(10);
  }
}
const pad = (n: number) => String(n).padStart(2, '0');
const afternoon = () => new WorldInfo(() => AFTERNOON);
/** "2026-11-20 06:00" in the assistant's zone. */
function local(date: Date, world = afternoon()) {
  const p = world.parts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

// ---------------------------------------------------------------------------
// 1. Wake word
// ---------------------------------------------------------------------------

test('wake word: accented and folded phrases, commas, original casing kept in the rest', t => {
  cleanEnv(t, ['WAKE_WORDS']);
  const cases: [string, string][] = [
    ['này em, bật đèn lên.', 'bật đèn lên.'],
    ['nay em bat den len', 'bat den len'],
    ['NÀY EM, Bật Đèn', 'Bật Đèn'],
    ['em ơi mấy giờ rồi', 'mấy giờ rồi'],
    ['trợ lý ơi, hẹn giờ mười phút.', 'hẹn giờ mười phút.'],
    ['ê em, tắt đèn', 'tắt đèn'],
    ['nè em hát đi', 'hát đi'],
    ['alo em, mở nhạc', 'mở nhạc'],
    ['này em'.normalize('NFD') + ', tắt đèn', 'tắt đèn'], // decomposed ASR output
  ];
  for (const [input, rest] of cases) assert.deepEqual(stripWakeWord(input), { woken: true, rest }, input);
});

test('wake word: wake phrase alone leaves an empty rest', t => {
  cleanEnv(t, ['WAKE_WORDS']);
  for (const input of ['Này em', 'này em.', 'hey em', 'ok em', 'em ơi!', 'trợ lý ơi']) {
    assert.deepEqual(stripWakeWord(input), { woken: true, rest: '' }, input);
  }
});

test('wake word: only within the first 3 words; "nay em đi học" (today) is not a wake word', t => {
  cleanEnv(t, ['WAKE_WORDS']);
  assert.deepEqual(stripWakeWord('ừ thì em ơi mở nhạc'), { woken: true, rest: 'mở nhạc' }, 'third word still counts');
  // "này em" mid-sentence is a demonstrative unless an interjection precedes it.
  assert.deepEqual(stripWakeWord('ừ, này em mở nhạc'), { woken: true, rest: 'mở nhạc' });
  for (const chat of ['cái này em làm chưa.', 'anh nói này em nghe.', 'thế này em ạ.', 'ừ thì này em mở nhạc'])
    assert.equal(stripWakeWord(chat).woken, false, chat);
  for (const input of ['anh nói là này em tắt đèn', 'à ờ ừm này em xem', 'mấy giờ rồi.', 'nay em đi học.',
    'hôm nay em đi học không', 'bật đèn lên']) {
    assert.deepEqual(stripWakeWord(input), { woken: false, rest: input.trim() }, input);
  }
});

test('wake word: WAKE_WORDS replaces the defaults (| , ; separators), restored afterwards', t => {
  cleanEnv(t, ['WAKE_WORDS']);
  process.env.WAKE_WORDS = 'bé ơi, alexa; ê cu';
  assert.deepEqual(stripWakeWord('bé ơi, tắt đèn.'), { woken: true, rest: 'tắt đèn.' });
  assert.deepEqual(stripWakeWord('be oi tat den'), { woken: true, rest: 'tat den' });
  assert.deepEqual(stripWakeWord('alexa play'), { woken: true, rest: 'play' });
  assert.deepEqual(stripWakeWord('ê cu mấy giờ rồi'), { woken: true, rest: 'mấy giờ rồi' });
  assert.equal(stripWakeWord('này em tắt đèn').woken, false, 'defaults no longer apply');
  process.env.WAKE_WORDS = '  ';
  assert.equal(stripWakeWord('này em tắt đèn').woken, true, 'blank list falls back to the defaults');
});

// ---------------------------------------------------------------------------
// 2. LED styling
// ---------------------------------------------------------------------------

test('led style: every colour, "xanh dương" beats bare "xanh", folded text', () => {
  const cases: [string, string, [number, number, number]][] = [
    ['đổi đèn sang màu tím.', 'tím', [160, 0, 255]],
    ['đèn màu đỏ', 'đỏ', [255, 0, 0]],
    ['đổi màu vàng', 'vàng', [255, 170, 0]],
    ['đèn màu cam', 'cam', [255, 70, 0]],
    ['đèn màu hồng', 'hồng', [255, 40, 120]],
    ['đèn màu trắng', 'trắng', [255, 255, 255]],
    ['đèn màu xanh ngọc', 'xanh ngọc', [0, 255, 200]],
    ['đèn màu xanh lá cây', 'xanh lá', [0, 255, 0]],
    ['chuyển đèn sang xanh dương', 'xanh dương', [0, 60, 255]],
    ['đổi đèn sang màu xanh nước biển', 'xanh dương', [0, 60, 255]],
    ['đổi đèn màu blue', 'xanh dương', [0, 60, 255]],
    ['đổi đèn sang màu xanh', 'xanh lá', [0, 255, 0]],
    ['đèn xanh', 'xanh lá', [0, 255, 0]],
    ['cho đèn màu đỏ.', 'đỏ', [255, 0, 0]],
    ['doi den sang mau tim', 'tím', [160, 0, 255]],
    ['den mau do', 'đỏ', [255, 0, 0]],
  ];
  for (const [input, colorName, color] of cases) {
    assert.deepEqual(parseLedStyle(input), { color, colorName, mode: 'manual' }, input);
  }
});

test('led style: effects, brightness and temperature mode', () => {
  const effects: [string, string][] = [
    ['cho đèn nhấp nháy', 'blink'], ['đèn chớp tắt', 'blink'], ['cho den nhap nhay', 'blink'],
    ['bật chế độ cầu vồng', 'rainbow'], ['đèn đổi màu liên tục', 'rainbow'],
    ['đèn kiểu nhịp thở', 'breathe'], ['cho đèn đứng yên', 'solid'], ['tắt hiệu ứng đèn', 'solid'],
  ];
  for (const [input, effect] of effects) assert.deepEqual(parseLedStyle(input), { effect, mode: 'manual' }, input);
  assert.deepEqual(parseLedStyle('đèn màu đỏ nhấp nháy'), { color: [255, 0, 0], colorName: 'đỏ', effect: 'blink', mode: 'manual' });

  const brightness: [string, number | 'up' | 'down'][] = [
    ['tăng độ sáng', 'up'], ['đèn sáng hơn', 'up'], ['cho đèn sáng lên', 'up'],
    ['giảm độ sáng', 'down'], ['đèn tối hơn', 'down'],
    ['độ sáng 50 phần trăm', 127], ['độ sáng 50%', 127], ['do sang 50 phan tram', 127], ['độ sáng 100%', 255],
    ['độ sáng năm phần trăm', 13], ['đèn sáng nhất', 255], ['đèn tối nhất', 8],
  ];
  for (const [input, value] of brightness) assert.deepEqual(parseLedStyle(input), { brightness: value }, input);
  assert.equal(parseLedStyle('độ sáng 0%'), undefined, '0 % is not a valid brightness');
  assert.deepEqual(parseLedStyle('đèn màu tím, độ sáng 30 phần trăm'),
    { color: [160, 0, 255], colorName: 'tím', brightness: 77, mode: 'manual' });

  for (const input of ['đèn báo nhiệt độ', 'đèn theo nhiệt độ phòng', 'den bao nhiet do']) {
    assert.deepEqual(parseLedStyle(input), { mode: 'temperature' }, input);
  }
  assert.deepEqual(parseLedStyle('đèn báo nhiệt độ, sáng hơn'), { mode: 'temperature', brightness: 'up' });
});

test('led style: questions, negations, on/off, music, thanks and room questions are not styles', () => {
  for (const input of ['đèn màu gì', 'đèn màu gì vậy', 'đèn đỏ phải không', 'đèn có sáng không', 'đừng đổi màu đèn',
    'không đổi màu đèn', 'bật đèn lên', 'tắt đèn', 'Bật đèn giúp em', 'mở nhạc cầu vồng', 'nhạc cầu vồng', 'bật bài hát màu nắng',
    'cảm ơn em', 'nhiet do phong bao nhieu', 'nhiệt độ phòng bao nhiêu', 'xanh dương', 'đổi sang xanh', 'xin chào']) {
    assert.equal(parseLedStyle(input), undefined, input);
  }
});

test('led style: a yes/no question about a colour is not a command', () => {
  assert.equal(parseLedStyle('em có thích màu đỏ không'), undefined);
  assert.equal(parseLedStyle('đèn màu đỏ có đẹp không'), undefined);
});

test('led style: brightness spoken as several number words ("năm mươi phần trăm")',
  () => {
    assert.deepEqual(parseLedStyle('độ sáng năm mươi phần trăm'), { brightness: 127 });
    assert.deepEqual(parseLedStyle('độ sáng hai mươi phần trăm'), { brightness: 51 });
  });

test('led style: spoken confirmation and temperature colours', () => {
  const reply = (input: string) => ledStyleReply(parseLedStyle(input)!);
  assert.equal(reply('đổi đèn sang màu tím'), 'Dạ, em đã chuyển đèn sang màu tím rồi đại ca.');
  assert.equal(reply('đèn màu đỏ nhấp nháy'), 'Dạ, em đã chuyển đèn sang màu đỏ, nhấp nháy rồi đại ca.');
  assert.equal(reply('bật chế độ cầu vồng'), 'Dạ, em đã chuyển đèn sang chế độ cầu vồng rồi đại ca.');
  assert.equal(reply('đèn kiểu nhịp thở'), 'Dạ, em đã chuyển đèn sang kiểu nhịp thở rồi đại ca.');
  assert.equal(reply('cho đèn đứng yên'), 'Dạ, em đã chuyển đèn sang sáng đứng yên rồi đại ca.');
  assert.equal(reply('tăng độ sáng'), 'Dạ, em đã chuyển đèn sang sáng hơn rồi đại ca.');
  assert.equal(reply('giảm độ sáng'), 'Dạ, em đã chuyển đèn sang dịu hơn rồi đại ca.');
  assert.equal(reply('độ sáng 50%'), 'Dạ, em đã chuyển đèn sang độ sáng 50 phần trăm rồi đại ca.');
  assert.equal(reply('đèn báo nhiệt độ'), 'Dạ, đèn giờ sẽ báo nhiệt độ phòng: mát là xanh dương, nóng là đỏ, đại ca.');

  // 22 °C and below blue, 34 °C and above red, green in between.
  assert.deepEqual(temperatureColor(10), [0, 60, 255]);
  assert.deepEqual(temperatureColor(22), [0, 60, 255]);
  assert.deepEqual(temperatureColor(34), [255, 0, 0]);
  assert.deepEqual(temperatureColor(45), [255, 0, 0]);
  assert.deepEqual(temperatureColor(28), [0, 255, 66]);
  for (let c = 22; c <= 34; c += 0.5) {
    const rgb = temperatureColor(c);
    assert.ok(rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255), `${c}: ${rgb}`);
  }
  // Warmer never gets bluer.
  for (let c = 22; c < 34; c++) assert.ok(temperatureColor(c + 1)[2] <= temperatureColor(c)[2], `${c}`);
});

// ---------------------------------------------------------------------------
// 3. Timers, alarms, Pomodoro parser
// ---------------------------------------------------------------------------

test('schedule: numbers and durations (digits, words, rưỡi, nửa tiếng, seconds, folded)', t => {
  cleanEnv(t, WORLD_ENV);
  assert.equal(vietnameseNumber('hai mươi lăm'), 25);
  assert.equal(vietnameseNumber('một trăm linh năm'), 105);
  assert.equal(vietnameseNumber('mười'), 10);
  assert.equal(vietnameseNumber('hai mươi mốt'), 21);
  assert.equal(vietnameseNumber('25'), 25);
  assert.equal(vietnameseNumber('con mèo'), undefined);
  assert.equal(vietnameseNumber(''), undefined);

  const world = afternoon();
  const cases: [string, number][] = [
    ['hẹn giờ mười phút.', 600_000], ['hẹn giờ 10 phút.', 600_000], ['hẹn giờ hai mươi lăm phút', 1_500_000],
    ['hẹn giờ một tiếng rưỡi', 5_400_000], ['hẹn giờ 2 tiếng rưỡi', 9_000_000], ['hẹn giờ 1 tiếng 30 phút', 5_400_000],
    ['hẹn giờ 1 tiếng 30 phút 20 giây', 5_420_000], ['hẹn giờ nửa tiếng', 1_800_000], ['hẹn giờ 30 giây', 30_000],
    ['đếm ngược 5 phút', 300_000], ['sau 20 phut goi anh', 1_200_000], ['hen gio muoi phut', 600_000],
    ['nhắc anh 5 phút nữa', 300_000], ['hẹn giờ mười phút nhé', 600_000],
  ];
  for (const [input, ms] of cases) assert.deepEqual(parseSchedule(input, world), { op: 'timer', ms, label: '' }, input);
  for (const input of ['hẹn giờ 3 giây', 'hẹn giờ 25 tiếng', 'hẹn giờ', 'báo thức']) {
    assert.equal(parseSchedule(input, world), undefined, input);
  }

  assert.equal(spokenDuration(5_400_000), '1 tiếng 30 phút');
  assert.equal(spokenDuration(3_600_000), '1 tiếng');
  assert.equal(spokenDuration(90_000), '1 phút 30 giây');
  assert.equal(spokenDuration(30_000), '30 giây');
});

test('schedule: reminder labels', t => {
  cleanEnv(t, WORLD_ENV);
  const world = afternoon();
  assert.deepEqual(parseSchedule('nhắc anh uống nước sau 20 phút', world), { op: 'timer', ms: 1_200_000, label: 'uống nước' });
  assert.deepEqual(parseSchedule('nhắc anh uống nước sau 20 phút nữa', world), { op: 'timer', ms: 1_200_000, label: 'uống nước' });
  assert.deepEqual(parseSchedule('nhắc anh uống thuốc sau 30 phút nhé', world), { op: 'timer', ms: 1_800_000, label: 'uống thuốc' });
  assert.deepEqual(parseSchedule('nhắc là uống thuốc sau 10 phút', world), { op: 'timer', ms: 600_000, label: 'uống thuốc' });
  const alarm = (input: string) => {
    const c = parseSchedule(input, world);
    assert.equal(c?.op, 'alarm', input);
    return [local((c as any).at), (c as any).label];
  };
  // 15:00 has passed at 15:33: the next 3 pm is tomorrow; "đi" stays in "đi học".
  assert.deepEqual(alarm('nhắc anh lúc 3 giờ chiều đi học'), ['2026-11-20 15:00', 'đi học']);
  assert.deepEqual(alarm('nhắc anh 8 giờ tối gọi mẹ'), ['2026-11-19 20:00', 'gọi mẹ']);
  assert.deepEqual(alarm('nhắc anh lúc 8 giờ tối nay gọi điện cho mẹ'), ['2026-11-19 20:00', 'gọi điện cho mẹ']);
});

test('schedule: a reminder whose task contains "tắt"/"bỏ" is not a cancel command',
  t => {
    cleanEnv(t, WORLD_ENV);
    const world = afternoon();
    assert.deepEqual(parseSchedule('nhắc anh tắt bếp sau 10 phút', world), { op: 'timer', ms: 600_000, label: 'tắt bếp' });
    assert.deepEqual(parseSchedule('nhắc anh bỏ rác sau 5 phút', world), { op: 'timer', ms: 300_000, label: 'bỏ rác' });
    assert.equal(parseSchedule('mười phút nữa nhắc anh tắt bếp', world)?.op, 'timer');
  });

test('schedule: alarms with period words, sáng mai, kém, h-notation and the next occurrence', t => {
  cleanEnv(t, WORLD_ENV);
  const at = (input: string, world = afternoon()) => {
    const c = parseSchedule(input, world);
    assert.equal(c?.op, 'alarm', input);
    assert.equal((c as any).label, '', input);
    assert.ok((c as any).at instanceof Date);
    return local((c as any).at);
  };
  const cases: [string, string][] = [
    ['đặt báo thức 6 giờ sáng', '2026-11-20 06:00'],
    ['báo thức 6 giờ sáng mai', '2026-11-20 06:00'],
    ['đặt báo thức sáu giờ sáng.', '2026-11-20 06:00'],
    ['dat bao thuc 6 gio sang', '2026-11-20 06:00'],
    ['đánh thức anh lúc 6 giờ sáng mai', '2026-11-20 06:00'],
    ['báo thức lúc 6 giờ 30 sáng', '2026-11-20 06:30'],
    ['báo thức 5 giờ rưỡi chiều', '2026-11-19 17:30'],
    ['báo thức 9 giờ tối', '2026-11-19 21:00'],
    ['báo thức 7 giờ tối nay', '2026-11-19 19:00'],
    ['báo thức 11 giờ đêm', '2026-11-19 23:00'],
    ['báo thức 12 giờ đêm', '2026-11-20 00:00'],
    ['báo thức 12 giờ trưa', '2026-11-20 12:00'],
    ['báo thức lúc 3 giờ sáng', '2026-11-20 03:00'],
    ['báo thức 3 giờ chiều mai', '2026-11-20 15:00'],
    ['báo thức lúc 2 giờ chiều', '2026-11-20 14:00'],   // past today -> tomorrow
    ['đặt báo thức lúc 15 giờ', '2026-11-20 15:00'],    // past today -> tomorrow
    // No period word: the next 6:45 or 18:45 / 6:30 or 18:30 ...
    ['đặt báo thức lúc 7 giờ kém 15', '2026-11-19 18:45'],
    ['báo thức 6h30', '2026-11-19 18:30'],
    ['báo thức lúc 6 giờ 30', '2026-11-19 18:30'],
    ['đặt báo thức lúc 5 giờ', '2026-11-19 17:00'],
    ['báo thức 6 giờ', '2026-11-19 18:00'],
    ['gọi anh dậy lúc 6 giờ', '2026-11-19 18:00'],
    ['báo thức lúc 3 giờ', '2026-11-20 03:00'],
  ];
  for (const [input, expected] of cases) assert.equal(at(input), expected, input);
  // At 05:00 the same words mean this morning / this afternoon.
  const early = new WorldInfo(() => new Date('2026-11-18T22:00:00Z'));
  assert.equal(at('báo thức 6 giờ', early), '2026-11-19 06:00');
  assert.equal(at('báo thức 6 giờ sáng', early), '2026-11-19 06:00');
  assert.equal(at('báo thức 4 giờ', early), '2026-11-19 16:00');
  assert.equal(at('báo thức 6 giờ sáng mai', early), '2026-11-20 06:00');
});

test('schedule: "6:30" / "15:40" clock notation', t => {
  cleanEnv(t, WORLD_ENV);
  const world = afternoon();
  const a = parseSchedule('đặt báo thức lúc 6:30', world);
  assert.equal(a?.op, 'alarm');
  assert.equal(local((a as any).at), '2026-11-19 18:30');
  const b = parseSchedule('đặt báo thức lúc 15:40', world);
  assert.equal(b?.op, 'alarm');
  assert.equal(local((b as any).at), '2026-11-19 15:40');
});

test('schedule: minutes spoken as several words ("sáu giờ ba mươi sáng mai")',
  t => {
    cleanEnv(t, WORLD_ENV);
    const c = parseSchedule('báo thức lúc sáu giờ ba mươi sáng mai', afternoon());
    assert.equal(c?.op, 'alarm');
    assert.equal(local((c as any).at), '2026-11-20 06:30');
  });

test('schedule: "10 phút nữa gọi anh dậy" is a relative alarm (timer)',
  t => {
    cleanEnv(t, WORLD_ENV);
    assert.deepEqual(parseSchedule('10 phút nữa gọi anh dậy', afternoon()), { op: 'timer', ms: 600_000, label: '' });
  });

test('schedule: Pomodoro defaults, custom lengths and cycles, questions', t => {
  cleanEnv(t, WORLD_ENV);
  const world = afternoon();
  const pomodoro = (focusMin: number, breakMin: number, cycles: number) => ({ op: 'pomodoro', focusMin, breakMin, cycles });
  for (const input of ['bắt đầu pomodoro', 'pomodoro', 'bắt đầu chế độ tập trung', 'bat dau pomodoro']) {
    assert.deepEqual(parseSchedule(input, world), pomodoro(25, 5, 4), input);
  }
  assert.deepEqual(parseSchedule('bật pomodoro 50 phút nghỉ 10 phút', world), pomodoro(50, 10, 4));
  assert.deepEqual(parseSchedule('pomodoro 30 phút nghỉ 5 phút 2 lượt', world), pomodoro(30, 5, 2));
  assert.deepEqual(parseSchedule('pomodoro 3 vòng', world), pomodoro(25, 5, 3));
  assert.deepEqual(parseSchedule('pomodoro nghỉ 10 phút', world), pomodoro(25, 10, 4));
  for (const input of ['pomodoro 200 phút', 'pomodoro mười lượt', 'pomodoro là gì', 'không cần pomodoro']) {
    assert.equal(parseSchedule(input, world), undefined, input);
  }
});

test('schedule: cancel kinds, status questions and sentences that are not schedules', t => {
  cleanEnv(t, WORLD_ENV);
  const world = afternoon();
  const cancels: [string, string][] = [
    ['hủy hẹn giờ', 'timer'], ['huy hen gio', 'timer'], ['dừng hẹn giờ', 'timer'],
    ['huỷ báo thức', 'alarm'], ['tắt báo thức', 'alarm'], ['thôi hủy báo thức đi', 'alarm'],
    ['dừng pomodoro', 'pomodoro'], ['tắt pomodoro', 'pomodoro'],
    ['hủy tất cả', 'all'], ['xóa hết hẹn giờ', 'all'], ['xoá hết báo thức', 'all'],
  ];
  for (const [input, kind] of cancels) assert.deepEqual(parseSchedule(input, world), { op: 'cancel', kind }, input);
  for (const input of ['còn bao lâu nữa', 'con bao lau nua', 'còn mấy phút nữa', 'hẹn giờ còn bao lâu',
    'báo thức lúc mấy giờ', 'có hẹn giờ nào chưa', 'em hẹn giờ những gì']) {
    assert.deepEqual(parseSchedule(input, world), { op: 'status' }, input);
  }
  for (const input of ['còn bao lâu nữa thì tết', 'em nhắc lại đi', 'nhắc lại', 'nhắc anh', 'pomodoro là gì', 'tắt đèn',
    'mấy giờ rồi', 'bật đèn lên', 'kể chuyện cười đi']) {
    assert.equal(parseSchedule(input, world), undefined, input);
  }
});

test('briefing trigger', () => {
  for (const input of ['chào buổi sáng', 'chào buổi sáng em.', 'đọc bản tin sáng', 'good morning', 'chao buoi sang', 'tóm tắt hôm nay']) {
    assert.equal(isBriefingRequest(input), true, input);
  }
  for (const input of ['bản tin sáng là gì', 'mấy giờ rồi', 'không cần bản tin hôm nay']) assert.equal(isBriefingRequest(input), false, input);
});

// ---------------------------------------------------------------------------
// 4. TimerStore
// ---------------------------------------------------------------------------

test('timer store: add, list sorted by due time per device, cancel by kind', t => {
  const clock = { now: 1_000_000 };
  const store = new TimerStore(() => clock.now);
  t.after(() => store.dispose());
  const changes: string[] = [];
  store.onChange(id => changes.push(id));
  const timer = store.add({ deviceId: 'd1', kind: 'timer', label: '', dueAt: clock.now + 600_000, durationMs: 600_000 });
  const alarm = store.add({ deviceId: 'd1', kind: 'alarm', label: 'đi học', dueAt: clock.now + 60_000 });
  const other = store.add({ deviceId: 'd2', kind: 'timer', label: '', dueAt: clock.now + 1000, durationMs: 1000 });
  assert.match(timer.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(timer.id, alarm.id);
  assert.equal(timer.createdAt, 1_000_000);
  assert.deepEqual(store.list('d1').map(e => e.id), [alarm.id, timer.id]);
  assert.deepEqual(store.list('d2'), [other]);
  assert.deepEqual(store.list('nobody'), []);
  assert.deepEqual(changes, ['d1', 'd1', 'd2']);

  assert.deepEqual(store.cancel('d1', 'pomodoro'), []);
  assert.equal(changes.length, 3, 'nothing removed: no change event');
  assert.deepEqual(store.cancel('d1', 'alarm').map(e => e.id), [alarm.id]);
  assert.deepEqual(store.list('d1').map(e => e.id), [timer.id]);
  assert.deepEqual(store.cancel('d1', 'all').map(e => e.id), [timer.id]);
  assert.deepEqual(store.list('d1'), []);
  assert.equal(store.list('d2').length, 1, 'other devices are untouched');
  assert.deepEqual(changes, ['d1', 'd1', 'd2', 'd1', 'd1']);
});

test('timer store: fire() removes the entry, then notifies onChange before onDue; unknown ids are ignored', t => {
  quiet(t);
  const store = new TimerStore(() => 0);
  t.after(() => store.dispose());
  const events: string[] = [];
  store.onDue(() => { throw new Error('a failing listener must not stop the others'); });
  store.onChange(id => events.push(`change:${id}:${store.list(id).length}`));
  store.onDue(({ entry, next }) => events.push(`due:${entry.label}:${next === undefined}`));
  const first = store.add({ deviceId: 'd1', kind: 'timer', label: 'trà', dueAt: 60_000, durationMs: 60_000 });
  store.add({ deviceId: 'd1', kind: 'timer', label: 'cơm', dueAt: 120_000, durationMs: 120_000 });
  events.length = 0;
  store.fire(first.id);
  assert.deepEqual(events, ['change:d1:1', 'due:trà:true']);
  store.fire(first.id);
  store.fire('missing');
  assert.equal(events.length, 2, 'fired entries are gone');
  assert.deepEqual(store.list('d1').map(e => e.label), ['cơm']);
});

test('timer store: real setTimeout fires a due entry once', async t => {
  const store = new TimerStore();
  t.after(() => store.dispose());
  const due: DueEvent[] = [];
  store.onDue(event => due.push(event));
  const entry = store.add({ deviceId: 'd1', kind: 'timer', label: '', dueAt: Date.now() + 40, durationMs: 40 });
  await until(() => due.length > 0, 2000);
  await sleep(100);
  assert.equal(due.length, 1);
  assert.equal(due[0].entry.id, entry.id);
  assert.deepEqual(store.list('d1'), []);
});

test('timer store: Pomodoro advances focus -> break -> focus -> ... -> end', t => {
  const clock = { now: 0 };
  const store = new TimerStore(() => clock.now);
  t.after(() => store.dispose());
  const due: DueEvent[] = [];
  store.onDue(event => due.push(event));
  let current = store.add({ deviceId: 'p', kind: 'pomodoro', label: '', dueAt: 25 * 60_000, durationMs: 25 * 60_000,
    pomodoro: { phase: 'focus', cycle: 1, cycles: 3, focusMin: 25, breakMin: 5 } });
  const seen: string[] = [];
  for (let step = 0; step < 10; step++) {
    clock.now = current.dueAt;
    store.fire(current.id);
    const { entry, next } = due.at(-1)!;
    assert.equal(entry.id, current.id);
    seen.push(`${entry.pomodoro!.phase}${entry.pomodoro!.cycle}`);
    if (!next) break;
    assert.notEqual(next.id, entry.id);
    assert.equal(next.kind, 'pomodoro');
    assert.equal(next.deviceId, 'p');
    const minutes = next.pomodoro!.phase === 'focus' ? 25 : 5;
    assert.equal(next.durationMs, minutes * 60_000);
    assert.equal(next.dueAt, clock.now + minutes * 60_000);
    assert.equal(next.createdAt, clock.now);
    assert.deepEqual(store.list('p').map(e => e.id), [next.id], 'exactly the next phase is scheduled');
    current = next;
  }
  assert.deepEqual(seen, ['focus1', 'break1', 'focus2', 'break2', 'focus3']);
  assert.equal(due.at(-1)!.next, undefined, 'the last focus phase ends the session');
  assert.deepEqual(store.list('p'), []);
});

test('timer store: at most 20 entries per device', t => {
  const store = new TimerStore(() => 0);
  t.after(() => store.dispose());
  const added = [];
  for (let i = 0; i < 20; i++) added.push(store.add({ deviceId: 'd1', kind: 'timer', label: `${i}`, dueAt: 60_000 + i, durationMs: 60_000 }));
  assert.throws(() => store.add({ deviceId: 'd1', kind: 'alarm', label: '', dueAt: 1e9 }), /TOO_MANY_TIMERS/);
  assert.equal(store.list('d1').length, 20);
  assert.doesNotThrow(() => store.add({ deviceId: 'd2', kind: 'timer', label: '', dueAt: 60_000, durationMs: 60_000 }));
  store.fire(added[0].id);
  assert.doesNotThrow(() => store.add({ deviceId: 'd1', kind: 'timer', label: 'again', dueAt: 60_000, durationMs: 60_000 }));
});

test('timer store: persistence round-trip, missed-entry grace and a corrupt file', async t => {
  quiet(t);
  const dir = await mkdtemp(join(tmpdir(), 'aiot-timers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'nested', 'timers.json');
  const now = Date.now();

  const first = new TimerStore();
  await first.load(file); // no file yet
  assert.deepEqual(first.list('d1'), []);
  first.add({ deviceId: 'd1', kind: 'alarm', label: 'đi học', dueAt: now + 3_600_000 });
  first.add({ deviceId: 'd1', kind: 'pomodoro', label: '', dueAt: now + 25 * 60_000, durationMs: 25 * 60_000,
    pomodoro: { phase: 'focus', cycle: 1, cycles: 4, focusMin: 25, breakMin: 5 } });
  await (first as any).saving;
  first.dispose();
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.length, 2);
  const second = new TimerStore();
  await second.load(file);
  t.after(() => second.dispose());
  assert.deepEqual(second.list('d1'), first.list('d1'));

  // Missed while the backend was down: within 10 min it still rings, older ones are dropped.
  await writeFile(file, JSON.stringify([
    { id: 'missed-recent', deviceId: 'd1', kind: 'alarm', label: '', dueAt: now - 5 * 60_000, createdAt: now - 3_600_000 },
    { id: 'missed-old', deviceId: 'd1', kind: 'alarm', label: '', dueAt: now - 20 * 60_000, createdAt: now - 3_600_000 },
    { id: 'future', deviceId: 'd1', kind: 'timer', label: '', dueAt: now + 3_600_000, createdAt: now, durationMs: 3_600_000 },
    { id: 'bad-kind', deviceId: 'd1', kind: 'weird', label: '', dueAt: now + 1000, createdAt: now },
    { id: 'bad-due', deviceId: 'd1', kind: 'timer', label: '', dueAt: 'soon', createdAt: now },
    null, { id: 7 },
  ]));
  const restored = new TimerStore();
  t.after(() => restored.dispose());
  const due: string[] = [];
  restored.onDue(({ entry }) => due.push(entry.id));
  await restored.load(file);
  await until(() => due.length === 1, 2000);
  assert.deepEqual(due, ['missed-recent']);
  assert.deepEqual(restored.list('d1').map(e => e.id), ['future']);
  await (restored as any).saving;
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).map((e: any) => e.id), ['future'], 'the fired entry is saved away');

  await writeFile(file, '{ not json');
  const corrupt = new TimerStore();
  t.after(() => corrupt.dispose());
  await assert.doesNotReject(corrupt.load(file));
  assert.deepEqual(corrupt.list('d1'), []);
});

// ---------------------------------------------------------------------------
// 5. AiotService integration (local provider, fetch mocked)
// ---------------------------------------------------------------------------

/** Open-Meteo /v1/forecast body for 19-21/11/2026 (local ISO times). */
function forecastBody() {
  const days = ['2026-11-19', '2026-11-20', '2026-11-21'];
  const time: string[] = [], rain: number[] = [];
  const today: Record<number, number> = { 10: 90, 15: 40, 16: 75, 17: 60 };
  days.forEach((day, d) => {
    for (let h = 0; h < 24; h++) {
      time.push(`${day}T${pad(h)}:00`);
      rain.push(d === 0 ? today[h] ?? 20 : 25);
    }
  });
  return {
    timezone: 'Asia/Ho_Chi_Minh',
    current: { time: '2026-11-19T15:30', temperature_2m: 31.6, relative_humidity_2m: 66, apparent_temperature: 36.2, weather_code: 3 },
    hourly: { time, precipitation_probability: rain },
    daily: { time: days, weather_code: [3, 61, 0], temperature_2m_max: [33.4, 30.2, 32.1], temperature_2m_min: [25.1, 24.6, 23.8],
      precipitation_probability_max: [80, 65, 10] },
  };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function useLocalService(t: any) {
  cleanEnv(t, [...WORLD_ENV, 'AI_PROVIDER', 'OLLAMA_URL', 'LOCAL_WHISPER_MODEL', 'ASR_MIN_CONFIDENCE', 'WAKE_WORDS']);
  quiet(t);
  process.env.AI_PROVIDER = 'ollama';
  process.env.OLLAMA_URL = 'http://ollama.test';
  // The clock is fixed at 15:33 (Date only: real setTimeout keeps working).
  t.mock.timers.enable({ apis: ['Date'], now: AFTERNOON.getTime() });
  const state = { model: { intent: 'chat', reply: 'Dạ.', trackId: '' } as any, ollama: 0, weather: 0,
    weatherDown: false, transcript: '', transcribe: 0 };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    if (init?.signal?.aborted) throw init.signal.reason;
    if (url.startsWith('https://api.open-meteo.com/v1/forecast?')) {
      state.weather++;
      if (state.weatherDown) throw new TypeError('fetch failed');
      return json(forecastBody());
    }
    if (url.endsWith('/transcribe')) { state.transcribe++; return json({ text: state.transcript, language: 'vi', confidence: 0.95 }); }
    if (url === 'http://ollama.test/api/chat') { state.ollama++; return json({ message: { content: JSON.stringify(state.model) } }); }
    throw new Error(`unexpected URL ${url}`);
  }) as typeof fetch;
  const ai = new AiotService();
  t.after(() => ai.timers.dispose());
  return { ai, state };
}

test('service: timers, reminders, alarms, Pomodoro, status and cancel are answered in code per device', async t => {
  const { ai, state } = useLocalService(t);
  const opts = { deviceId: 'esp-1' };
  const ask = async (text: string, options: any = opts) => {
    const decision = await ai.analyzeText(text, undefined, [], [], signal(), true, options);
    assert.doesNotThrow(() => Decision.parse(decision), text);
    assert.equal(decision.intent, 'schedule', text);
    assert.equal(decision.transcript, text);
    return decision;
  };

  assert.equal((await ask('hẹn giờ mười phút.')).reply, 'Dạ, em đã hẹn giờ 10 phút, xong lúc 3 giờ 43 phút chiều.');
  assert.equal((await ask('nhắc anh uống nước sau 20 phút')).reply,
    'Dạ, em đã hẹn giờ 20 phút, xong lúc 3 giờ 53 phút chiều, em sẽ nhắc đại ca uống nước.');
  assert.equal((await ask('đặt báo thức 6 giờ sáng mai')).reply, 'Dạ, em đã đặt báo thức lúc 6 giờ sáng ngày mai.');
  assert.equal((await ask('nhắc anh lúc 8 giờ tối gọi mẹ')).reply, 'Dạ, em đã đặt lời nhắc lúc 8 giờ tối để nhắc đại ca gọi mẹ.');
  const entries = ai.timers.list('esp-1');
  assert.deepEqual(entries.map(e => [e.kind, e.label, e.dueAt - AFTERNOON.getTime()]), [
    ['timer', '', 600_000], ['timer', 'uống nước', 1_200_000], ['alarm', 'gọi mẹ', 4 * 3_600_000 + 27 * 60_000],
    ['alarm', '', 14 * 3_600_000 + 27 * 60_000],
  ]);
  assert.equal(entries[0].durationMs, 600_000);
  assert.equal((await ask('còn bao lâu nữa')).reply, 'Dạ, hẹn giờ còn 10 phút; hẹn giờ uống nước còn 20 phút; nhắc gọi mẹ lúc 8 giờ tối.');

  const pomodoro = await ask('bắt đầu pomodoro');
  assert.equal(pomodoro.reply, 'Dạ, bắt đầu Pomodoro 4 lượt: tập trung 25 phút, nghỉ 5 phút. Đèn đỏ là tập trung, đèn xanh là nghỉ. Cố lên đại ca!');
  assert.deepEqual(pomodoro.action, { pomodoro: 'start', led: { color: [255, 0, 0], colorName: 'đỏ', effect: 'solid', mode: 'manual' } });
  await ask('pomodoro 30 phút nghỉ 5 phút 2 lượt');
  const sessions = ai.timers.list('esp-1').filter(e => e.kind === 'pomodoro');
  assert.equal(sessions.length, 1, 'a new Pomodoro replaces the old one');
  assert.deepEqual(sessions[0].pomodoro, { phase: 'focus', cycle: 1, cycles: 2, focusMin: 30, breakMin: 5 });
  assert.match((await ask('còn bao lâu nữa')).reply, /^Dạ, hẹn giờ còn 10 phút; hẹn giờ uống nước còn 20 phút; lượt tập trung thứ 1 còn 30 phút\.$/);

  const stop = await ask('dừng pomodoro');
  assert.deepEqual([stop.reply, stop.action], ['Dạ, em đã dừng Pomodoro, đèn trở lại như cũ.', { pomodoro: 'stop' }]);
  assert.equal((await ask('hủy hẹn giờ')).reply, 'Dạ, em đã hủy 2 hẹn giờ.');
  assert.equal((await ask('hủy hẹn giờ')).reply, 'Dạ, hiện không có hẹn giờ nào để hủy ạ.');
  assert.equal((await ask('hủy tất cả')).reply, 'Dạ, em đã hủy 2 mục hẹn giờ và báo thức.');
  assert.equal((await ask('còn bao lâu nữa')).reply, 'Dạ, hiện không có hẹn giờ hay báo thức nào ạ.');
  assert.equal((await ask('hẹn giờ 5 phút', {})).reply, 'Dạ em chưa thấy thiết bị nào đang kết nối để hẹn giờ, đại ca.');

  for (let i = 0; i < 20; i++) ai.timers.add({ deviceId: 'esp-1', kind: 'timer', label: '', dueAt: Date.now() + 3_600_000, durationMs: 3_600_000 });
  assert.equal((await ask('hẹn giờ 5 phút')).reply, 'Dạ, đại ca đã đặt nhiều hẹn giờ quá rồi, hủy bớt giúp em nhé.');
  assert.equal(state.ollama, 0, 'schedules never reach Qwen');
});

test('service: LED styles become led_style decisions with action.led; on/off and chat still go to Qwen', async t => {
  const { ai, state } = useLocalService(t);
  const purple = await ai.analyzeText('đổi đèn sang màu tím.', undefined, [], [], signal(), true, { deviceId: 'esp-1' });
  assert.deepEqual(purple, { transcript: 'đổi đèn sang màu tím.', language: 'vi', intent: 'led_style', trackId: '',
    reply: 'Dạ, em đã chuyển đèn sang màu tím rồi đại ca.', action: { led: { color: [160, 0, 255], colorName: 'tím', mode: 'manual' } } });
  assert.doesNotThrow(() => Decision.parse(purple));
  const dim = await ai.analyzeText('độ sáng 50%', undefined, [], [], signal());
  assert.deepEqual([dim.intent, dim.action], ['led_style', { led: { brightness: 127 } }]);
  const temp = await ai.analyzeText('đèn báo nhiệt độ', undefined, [], [], signal());
  assert.deepEqual([temp.intent, temp.action], ['led_style', { led: { mode: 'temperature' } }]);
  assert.equal(state.ollama, 0);

  state.model = { intent: 'led_on', reply: 'Dạ.', trackId: '' };
  assert.equal((await ai.analyzeText('bật đèn lên', undefined, [], [], signal(), false)).intent, 'led_on');
  state.model = { intent: 'chat', reply: 'Dạ, không có gì ạ.', trackId: '' };
  const thanks = await ai.analyzeText('cảm ơn em', undefined, [], [], signal());
  assert.equal(thanks.intent, 'chat');
  assert.equal(thanks.action, undefined);
  assert.equal(state.ollama, 2);
});

test('service: the briefing has greeting, clock, weather, room sensor and today\'s alarm in at most 400 characters', async t => {
  const { ai, state } = useLocalService(t);
  const sensor = { temperature: 27.4, humidity: 61.2, receivedAt: Date.now() };
  ai.timers.add({ deviceId: 'esp-1', kind: 'alarm', label: '', dueAt: AFTERNOON.getTime() + 4 * 3_600_000 + 27 * 60_000 }); // 20:00
  ai.timers.add({ deviceId: 'esp-1', kind: 'alarm', label: '', dueAt: AFTERNOON.getTime() + 24 * 3_600_000 }); // tomorrow: not mentioned
  const brief = await ai.analyzeText('chào buổi sáng', sensor, [], [], signal(), true, { deviceId: 'esp-1' });
  assert.equal(brief.intent, 'briefing');
  assert.equal(brief.reply, 'Chào buổi chiều đại ca! Bây giờ là 3 giờ 33 phút chiều, thứ Năm ngày 19 tháng 11. ' +
    'Thành phố Hồ Chí Minh bây giờ trời nhiều mây, từ 25 đến 33 độ, khả năng mưa 75 phần trăm, nhớ mang áo mưa nhé. ' +
    'Trong phòng đang 27,4 độ, độ ẩm 61 phần trăm. Hôm nay đại ca có báo thức lúc 8 giờ tối. Chúc đại ca một ngày thật tốt!');
  assert.ok(brief.reply.length <= 400);
  assert.equal(state.ollama, 0);
  assert.equal(state.weather, 1);

  // Morning greeting; a stale sensor is left out.
  t.mock.timers.setTime(new Date('2026-11-19T00:15:00Z').getTime()); // 07:15
  const morning = await ai.briefing({ ...sensor, receivedAt: Date.now() - 60_000 }, undefined, signal());
  assert.match(morning, /^Chào buổi sáng đại ca! Bây giờ là 7 giờ 15 phút sáng, thứ Năm ngày 19 tháng 11\. /);
  assert.doesNotMatch(morning, /Trong phòng/);

  // Weather down: the rest is still spoken.
  (ai as any).world = new WorldInfo();
  state.weatherDown = true;
  const offline = await ai.briefing(undefined, undefined, signal());
  assert.equal(offline, 'Chào buổi sáng đại ca! Bây giờ là 7 giờ 15 phút sáng, thứ Năm ngày 19 tháng 11. Chúc đại ca một ngày thật tốt!');

  // An over-long part is dropped instead of breaking the 400-character limit.
  state.weatherDown = false;
  (ai as any).world = new WorldInfo();
  process.env.WEATHER_LAT = '10.8'; process.env.WEATHER_LON = '106.6'; process.env.WEATHER_PLACE = 'Phường '.repeat(50);
  const long = await ai.briefing({ ...sensor, receivedAt: Date.now() }, undefined, signal());
  assert.ok(long.length <= 400, `${long.length}`);
  assert.match(long, /^Chào buổi sáng đại ca!.*Trong phòng đang 27,4 độ.*Chúc đại ca một ngày thật tốt!$/);
  assert.doesNotMatch(long, /Phường/);
});

test('service: analyze() with wakeRequired ignores room talk silently and strips the wake word', async t => {
  const { ai, state } = useLocalService(t);
  const sensor = { temperature: 27.4, humidity: 61.2, receivedAt: Date.now() };
  const hear = (transcript: string, wakeRequired = true) => {
    state.transcript = transcript;
    return ai.analyze(Buffer.alloc(3200), sensor, [], [], signal(), true, { deviceId: 'esp-1', wakeRequired });
  };
  for (const talk of ['mấy giờ rồi.', 'hôm nay trời đẹp quá đi chơi không.', 'nay em đi học.', 'bật đèn lên.']) {
    assert.deepEqual(await hear(talk), { transcript: talk, language: 'vi', intent: 'ignore', reply: '', trackId: '' }, talk);
  }
  assert.equal(state.ollama, 0, 'ignored speech never reaches Qwen');
  assert.equal(state.weather, 0);

  const time = await hear('Trợ lý ơi, mấy giờ rồi.');
  assert.deepEqual([time.intent, time.transcript, time.reply], ['time', 'mấy giờ rồi.', 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.']);
  assert.deepEqual(await hear('trợ lý hơi.'), { transcript: 'trợ lý hơi.', language: 'vi', intent: 'chat', reply: 'Dạ, em nghe đây đại ca.', trackId: '' });
  const timer = await hear('Trợ lý ơi hẹn giờ mười phút.');
  assert.equal(timer.intent, 'schedule');
  assert.equal(ai.timers.list('esp-1').length, 1);
  // Follow-up window (wakeRequired false): no wake word needed.
  assert.equal((await hear('mấy giờ rồi.', false)).intent, 'time');
  assert.equal((await hear('')).intent, 'ignore');
  assert.equal(state.ollama, 0);
  process.env.WAKE_WORDS = 'trợ lý|này em|em ơi';
  assert.equal((await hear('này em, mấy giờ rồi.')).intent, 'time');
  assert.equal((await hear('em ơi hẹn giờ mười phút.')).intent, 'schedule');
});

// ---------------------------------------------------------------------------
// 6. Gateway: LED styles, timer announcements, countdown
// ---------------------------------------------------------------------------

// Like the current firmware: hello reports the real LED style (boot defaults here).
const HELLO = (id: string) => JSON.stringify({ type: 'hello', device_id: id, audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 },
  led_enabled: true, led_color: [0, 255, 0], led_effect: 'solid', led_brightness: 40 });

async function startGateway(t: any, ai: any) {
  cleanEnv(t, ['DEVICE_TOKEN', 'WAKE_WORD', 'WAKE_WINDOW_MS', 'WAKE_FOLLOWUP_MS', 'VAD_SILENCE_MS',
    'DEMO_FAST_CONFIRMATIONS', 'AI_PROVIDER', 'LOCAL_TTS_TIMEOUT_MS']);
  quiet(t);
  process.env.DEVICE_TOKEN = 'skills-test-token-with-at-least-24-characters';
  const http = createServer(), gateway = new AiotGateway(ai as unknown as AiotService, new HistoryStore());
  gateway.attach(http);
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  t.after(async () => { gateway.onModuleDestroy(); await new Promise<void>(resolve => http.close(() => resolve())); });
  return { gateway, url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/aiot` };
}

/** A fake ESP32: records every JSON message, ACKs LED commands and reports playback done unless told not to. */
async function connectDevice(t: any, url: string, id: string, options: { autoAck?: boolean } = {}) {
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${process.env.DEVICE_TOKEN}` } });
  const device = { ws, messages: [] as any[], autoAck: options.autoAck ?? true,
    ack(command: any) { ws.send(JSON.stringify({ type: 'ack', id: command.id, device: 'led', action: command.action, enabled: command.action !== 'off' })); },
    of(type: string) { return device.messages.filter(m => m.type === type); },
    commands() { return device.messages.filter(m => m.type === 'command'); },
    listening() { return device.messages.filter(m => m.type === 'status' && m.state === 'listening').length; },
  };
  ws.on('message', (data, binary) => {
    if (binary) return;
    const message = JSON.parse(data.toString());
    device.messages.push(message);
    if (message.type === 'command' && device.autoAck) device.ack(message);
    if (message.type === 'audio_end') ws.send(JSON.stringify({ type: 'playback_done', id: message.id }));
  });
  t.after(() => ws.close());
  await once(ws, 'open');
  ws.send(HELLO(id));
  await until(() => device.listening() > 0);
  return device;
}
const led = (m: any) => m.action === 'color' ? `color ${m.r},${m.g},${m.b}` : m.action === 'effect' ? `effect ${m.effect}` :
  m.action === 'brightness' ? `brightness ${m.value}` : m.action;

test('gateway: a retried LED colour command keeps the same ID and RGB values', async t => {
  cleanEnv(t, ['LED_ACK_RESEND_MS']);
  process.env.LED_ACK_RESEND_MS = '100';
  const ai = {
    async analyzeText(): Promise<DecisionValue> {
      return { transcript: 'đèn tím', language: 'vi', intent: 'led_style', reply: 'Dạ.', trackId: '',
        action: { led: { color: [160, 0, 255], mode: 'manual' } } };
    },
    async speak() { return Buffer.alloc(640); },
  };
  const { gateway, url } = await startGateway(t, ai);
  const device = await connectDevice(t, url, 'led-retry', { autoAck: false });
  const result = gateway.submitDashboardText('led-retry', 'đèn tím');
  await until(() => device.commands().length >= 2);
  const [first, retry] = device.commands();
  assert.deepEqual(retry, first);
  assert.equal(led(retry), 'color 160,0,255');
  device.ack(retry);
  assert.equal((await result).intent, 'led_style');
});

test('gateway: a led_style decision sends colour then effect, each after the previous ACK, before the reply', async t => {
  const decisions: DecisionValue[] = [];
  const style = (led: any): DecisionValue => ({ transcript: 'đèn', language: 'vi', intent: 'led_style', reply: 'Dạ.', trackId: '', action: { led } });
  const ai = {
    timers: new TimerStore(), world: afternoon(),
    async analyzeText() { return decisions.shift()!; },
    async speak() { return Buffer.alloc(640); },
  };
  t.after(() => ai.timers.dispose());
  const { gateway, url } = await startGateway(t, ai);
  const dev = await connectDevice(t, url, 'led-dev', { autoAck: false });
  const turn = async (decision: DecisionValue) => {
    decisions.push(decision);
    const before = dev.listening();
    const result = await gateway.submitDashboardText('led-dev', 'đèn');
    await until(() => dev.listening() > before);
    return result;
  };

  decisions.push(style({ color: [160, 0, 255], colorName: 'tím', effect: 'blink', mode: 'manual' }));
  const listening = dev.listening();
  const result = gateway.submitDashboardText('led-dev', 'đổi đèn sang màu tím nhấp nháy');
  await until(() => dev.commands().length === 1);
  await sleep(150);
  assert.deepEqual(dev.commands().map(led), ['color 160,0,255'], 'the effect waits for the colour ACK');
  assert.equal(dev.of('chat').length, 0, 'no reply before the device confirmed');
  dev.ack(dev.commands()[0]);
  await until(() => dev.commands().length === 2);
  await sleep(100);
  assert.equal(led(dev.commands()[1]), 'effect blink');
  assert.equal(dev.of('chat').length, 0);
  dev.ack(dev.commands()[1]);
  assert.equal((await result).intent, 'led_style');
  await until(() => dev.listening() > listening);
  assert.equal(dev.of('chat').length, 1);
  assert.ok(dev.commands().every(c => c.device === 'led' && typeof c.id === 'string'));

  dev.autoAck = true;
  dev.messages.length = 0;
  await turn(style({ brightness: 'up' }));
  await turn(style({ brightness: 'down' }));
  await turn(style({ brightness: 127 }));
  await turn(style({ color: [160, 0, 255], colorName: 'tím', mode: 'manual' })); // unchanged: nothing sent
  assert.deepEqual(dev.commands().map(led), ['brightness 80', 'brightness 40', 'brightness 127']);

  // Temperature mode: colour from the sensor, then follows new readings at most every 15 s.
  dev.messages.length = 0;
  dev.ws.send(JSON.stringify({ type: 'sensor', valid: true, temperature: 34, humidity: 60 }));
  await sleep(50);
  await turn(style({ mode: 'temperature' }));
  assert.deepEqual(dev.commands().map(led), ['color 255,0,0', 'effect solid']);
  dev.ws.send(JSON.stringify({ type: 'sensor', valid: true, temperature: 22, humidity: 60 }));
  await until(() => dev.commands().length === 3);
  assert.equal(led(dev.commands()[2]), 'color 0,60,255');
  dev.ws.send(JSON.stringify({ type: 'sensor', valid: true, temperature: 34, humidity: 60 }));
  await sleep(200);
  assert.equal(dev.commands().length, 3, 'recoloured at most every 15 s');
  // A manual colour leaves temperature mode.
  await turn(style({ color: [255, 40, 120], colorName: 'hồng', mode: 'manual' }));
  assert.equal(led(dev.commands().at(-1)), 'color 255,40,120');
});

test('gateway: a fired timer shows the text, blinks the LED, speaks twice and restores the LED; countdown follows the store', async t => {
  const spoken: string[] = [];
  let briefings = 0;
  const ai = {
    timers: new TimerStore(), world: afternoon(),
    async speak(text: string) { spoken.push(text); return Buffer.alloc(640); },
    async briefing() { briefings++; return 'Chào buổi sáng đại ca!'; },
  };
  t.after(() => ai.timers.dispose());
  const { url } = await startGateway(t, ai);
  const dev = await connectDevice(t, url, 'timer-dev');
  await until(() => dev.of('countdown').length > 0);
  assert.deepEqual(dev.of('countdown')[0], { type: 'countdown', ms: 0, label: '' }, 'hello pushes the (empty) countdown');

  const entry = ai.timers.add({ deviceId: 'timer-dev', kind: 'timer', label: 'uống nước', dueAt: Date.now() + 600_000, durationMs: 600_000 });
  await until(() => dev.of('countdown').length === 2);
  const countdown = dev.of('countdown')[1];
  assert.equal(countdown.label, 'HEN GIO');
  assert.ok(countdown.ms > 590_000 && countdown.ms <= 600_000, `${countdown.ms}`);
  // Alarms appear on the OLED only in their last hour.
  ai.timers.add({ deviceId: 'timer-dev', kind: 'alarm', label: '', dueAt: Date.now() + 300_000 });
  await until(() => dev.of('countdown').length === 3);
  assert.equal(dev.of('countdown')[2].label, 'BAO THUC');

  dev.messages.length = 0;
  const listening = dev.listening();
  ai.timers.fire(entry.id);
  await until(() => dev.listening() > listening, 8000);
  const types = dev.messages.map(m => m.type === 'command' ? led(m) : m.type);
  assert.deepEqual(dev.commands().map(led), ['color 255,90,0', 'effect alert', 'color 0,255,0', 'effect solid']);
  assert.deepEqual(spoken, ['Reng reng! Hết 10 phút rồi, đại ca nhớ uống nước nhé!']);
  assert.equal(dev.of('audio_start').length, 2, 'a timer is repeated twice');
  const at = (name: string) => types.indexOf(name);
  assert.ok(at('display') < at('color 255,90,0') && at('effect alert') < at('audio_start'), types.join());
  assert.ok(types.lastIndexOf('audio_end') < at('color 0,255,0'), types.join());
  assert.ok(at('effect solid') < types.lastIndexOf('status'), types.join());
  assert.equal(dev.of('countdown').at(-1).label, 'BAO THUC', 'the countdown moves to the next entry');
  assert.equal(briefings, 0, 'an afternoon timer has no briefing');

  // A morning alarm without a label rings three times and continues with the briefing.
  ai.world = new WorldInfo(() => new Date('2026-11-19T00:00:00Z')); // 07:00
  dev.messages.length = 0; spoken.length = 0;
  const morning = dev.listening();
  ai.timers.fire(ai.timers.list('timer-dev')[0].id);
  await until(() => dev.listening() > morning, 10000);
  // The briefing voice is prepared while the alarm rings, so both are synthesized; the screen shows the alarm first.
  assert.deepEqual([...spoken].sort(), ['Chào buổi sáng đại ca!', 'Reng reng! Đến giờ báo thức rồi, đại ca dậy thôi!']);
  assert.equal(dev.of('audio_start').length, 4, '3 rings + briefing');
  const shownTexts = dev.of('display').length;
  assert.ok(shownTexts >= 2, 'alarm text, then the briefing text');
  assert.equal(briefings, 1);
  assert.deepEqual(dev.commands().map(led), ['color 255,0,0', 'effect alert', 'color 0,255,0', 'effect solid']);
  assert.deepEqual(dev.of('countdown').at(-1), { type: 'countdown', ms: 0, label: '' });
});

test('gateway: interrupting an alarm still restores the LED', async t => {
  const ai = {
    timers: new TimerStore(), world: afternoon(),
    async speak() { return Buffer.alloc(32_000); }, // 1 s of audio
  };
  t.after(() => ai.timers.dispose());
  const { url } = await startGateway(t, ai);
  const dev = await connectDevice(t, url, 'stop-dev');
  const entry = ai.timers.add({ deviceId: 'stop-dev', kind: 'alarm', label: 'đi học', dueAt: Date.now() + 600_000 });
  dev.messages.length = 0;
  ai.timers.fire(entry.id);
  await until(() => dev.of('audio_start').length === 1);
  dev.ws.send(JSON.stringify({ type: 'interrupt' }));
  await until(() => dev.listening() > 0, 8000);
  assert.equal(dev.of('audio_start').length, 1, 'no more rings after the interrupt');
  assert.deepEqual(dev.commands().map(led), ['color 255,0,0', 'effect alert', 'color 0,255,0', 'effect solid']);
});

test('gateway: Pomodoro colours (focus red, break green breathe) and restore at the end', async t => {
  const spoken: string[] = [];
  let decision: DecisionValue | undefined;
  const ai: any = {
    timers: new TimerStore(), world: afternoon(),
    async analyzeText(_text: string, _s: any, _h: any, _tracks: any, _signal: any, _led: any, options: any) {
      ai.timers.add({ deviceId: options.deviceId, kind: 'pomodoro', label: '', dueAt: Date.now() + 25 * 60_000, durationMs: 25 * 60_000,
        pomodoro: { phase: 'focus', cycle: 1, cycles: 2, focusMin: 25, breakMin: 5 } });
      return decision;
    },
    async speak(text: string) { spoken.push(text); return Buffer.alloc(640); },
  };
  t.after(() => ai.timers.dispose());
  const { gateway, url } = await startGateway(t, ai);
  const dev = await connectDevice(t, url, 'pomo-dev');
  decision = { transcript: 'bắt đầu pomodoro', language: 'vi', intent: 'schedule', reply: 'Dạ.', trackId: '',
    action: { pomodoro: 'start', led: { color: [255, 0, 0], colorName: 'đỏ', effect: 'solid', mode: 'manual' } } };
  let before = dev.listening();
  await gateway.submitDashboardText('pomo-dev', 'bắt đầu pomodoro');
  await until(() => dev.listening() > before);
  assert.deepEqual(dev.commands().map(led), ['color 255,0,0']);
  assert.deepEqual([dev.of('countdown').at(-1).label, dev.of('countdown').at(-1).ms > 24 * 60_000], ['TAP TRUNG', true]);

  const fireNext = async () => {
    dev.messages.length = 0;
    const listening = dev.listening();
    ai.timers.fire(ai.timers.list('pomo-dev')[0].id);
    await until(() => dev.listening() > listening, 8000);
    return dev.commands().map(led);
  };
  assert.deepEqual(await fireNext(), ['color 0,255,0', 'effect breathe']);
  assert.equal(dev.of('countdown').at(-1).label, 'NGHI');
  assert.deepEqual(await fireNext(), ['color 255,0,0', 'effect solid']);
  assert.equal(dev.of('countdown').at(-1).label, 'TAP TRUNG');
  assert.deepEqual(await fireNext(), ['color 0,255,0'], 'back to the colour from before the Pomodoro');
  assert.deepEqual(dev.of('countdown').at(-1), { type: 'countdown', ms: 0, label: '' });
  assert.deepEqual(spoken, ['Dạ.', 'Hết 25 phút tập trung rồi! Đại ca nghỉ 5 phút nhé.',
    'Hết giờ nghỉ rồi, vào lượt tập trung thứ 2 trong 25 phút nào!', 'Hoàn thành 2 lượt Pomodoro rồi, đại ca giỏi quá!']);
  assert.equal(dev.of('audio_start').length, 1, 'Pomodoro phases are spoken once');

  // "dừng pomodoro" restores the LED too.
  dev.messages.length = 0;
  before = dev.listening();
  await gateway.submitDashboardText('pomo-dev', 'bắt đầu pomodoro');
  await until(() => dev.listening() > before);
  decision = { transcript: 'dừng pomodoro', language: 'vi', intent: 'schedule', reply: 'Dạ.', trackId: '', action: { pomodoro: 'stop' } };
  ai.analyzeText = async () => { ai.timers.cancel('pomo-dev', 'pomodoro'); return decision; };
  before = dev.listening();
  await gateway.submitDashboardText('pomo-dev', 'dừng pomodoro');
  await until(() => dev.listening() > before);
  assert.deepEqual(dev.commands().map(led), ['color 255,0,0', 'color 0,255,0']);
});

test('gateway: microphone turns need the wake word except right after a reply; dashboard text never does', async t => {
  const seen: any[] = [];
  const replies: DecisionValue['intent'][] = ['ignore', 'chat', 'chat'];
  const ai = {
    timers: new TimerStore(), world: afternoon(),
    async analyze(_pcm: Buffer, _s: any, _h: any, _t: any, _signal: any, _led: any, options: any) {
      seen.push(options);
      const intent = replies.shift() ?? 'chat';
      return { transcript: 'x', language: 'vi', intent, reply: intent === 'ignore' ? '' : 'Dạ.', trackId: '' };
    },
    async analyzeText(_text: string, _s: any, _h: any, _t: any, _signal: any, _led: any, options: any) {
      seen.push(options);
      return { transcript: 'x', language: 'vi', intent: 'chat', reply: 'Dạ.', trackId: '' };
    },
    async speak() { return Buffer.alloc(640); },
  };
  t.after(() => ai.timers.dispose());
  const { gateway, url } = await startGateway(t, ai);
  const dev = await connectDevice(t, url, 'wake-dev');
  const voice = Buffer.alloc(640);
  for (let i = 0; i < 320; i++) voice.writeInt16LE(i % 2 ? 2000 : -2000, i * 2);
  const speakToDevice = async () => {
    const before = dev.listening();
    for (let i = 0; i < 12; i++) dev.ws.send(voice);
    for (let i = 0; i < 63; i++) dev.ws.send(Buffer.alloc(640));
    await until(() => dev.listening() > before, 8000);
    await sleep(1100); // stay under the per-second transport limit
  };
  dev.messages.length = 0;
  await speakToDevice();
  assert.deepEqual(seen[0], { deviceId: 'wake-dev', wakeRequired: true });
  assert.equal(dev.of('chat').length + dev.of('display').length, 0, 'ignored room talk stays silent and off the screen');
  await speakToDevice();
  assert.equal(seen[1].wakeRequired, true, 'an ignored turn does not open the follow-up window');
  assert.equal(dev.of('chat').length, 1);
  await speakToDevice();
  assert.equal(seen[2].wakeRequired, false, 'follow-up right after a reply');
  const before = dev.listening();
  await gateway.submitDashboardText('wake-dev', 'xin chào');
  await until(() => dev.listening() > before);
  assert.equal(seen[3].wakeRequired, false);
  process.env.WAKE_WORD = 'off'; process.env.WAKE_WINDOW_MS = '1';
  await sleep(20);
  await speakToDevice();
  assert.equal(seen[4].wakeRequired, false, 'WAKE_WORD=off');
});

// ---------------------------------------------------------------------------
// Regressions from the adversarial review (parsers)
// ---------------------------------------------------------------------------
test('review: reminders containing tắt/bỏ/thôi create timers instead of cancelling', () => {
  const w = afternoon();
  for (const [q, label] of [['nhắc anh tắt bếp sau mười phút.', 'tắt bếp'], ['mười phút nữa nhắc anh tắt bếp.', 'tắt bếp'],
    ['nhắc anh bỏ rác sau 5 phút', 'bỏ rác']] as const) {
    const c = parseSchedule(q, w);
    assert.equal(c?.op, 'timer', q);
    assert.equal((c as any).label, label, q);
  }
  assert.equal(parseSchedule('chắc phải tập trung học thôi.', w), undefined);
  assert.equal(parseSchedule('anh cần tập trung làm việc.', w), undefined);
  assert.deepEqual(parseSchedule('hủy hẹn giờ.', w), { op: 'cancel', kind: 'timer' });
  assert.deepEqual(parseSchedule('dừng pomodoro.', w), { op: 'cancel', kind: 'pomodoro' });
});

test('review: spoken minutes, colon clocks, weekdays and relative alarms', () => {
  const w = afternoon(); // Thu 19/11 15:33 +07
  const at = (q: string) => { const c = parseSchedule(q, w) as any; return c?.op === 'alarm' ? w.parts(c.at) : c; };
  assert.deepEqual(at('báo thức sáu giờ ba mươi sáng mai.'), { ...w.parts(new Date('2026-11-19T23:30:00Z')) });
  assert.equal(at('đặt báo thức lúc bảy giờ hai mươi sáng.').minute, 20);
  assert.equal(at('đặt báo thức lúc 6:30.').minute, 30);
  const monday = at('đặt báo thức 6 giờ sáng thứ hai.');
  assert.equal(monday.day, 23); assert.equal(monday.hour, 6);
  assert.deepEqual(parseSchedule('10 phút nữa gọi anh dậy.', w), { op: 'timer', ms: 600_000, label: '' });
  assert.deepEqual(parseSchedule('báo thức sau 30 phút.', w), { op: 'timer', ms: 1_800_000, label: '' });
  assert.deepEqual(parseSchedule('nhac anh sau muoi phut', w), { op: 'timer', ms: 600_000, label: '' });
  assert.equal(parseSchedule('mẹ nhắc anh học bài hai tiếng.', w), undefined);
  assert.equal(parseSchedule('hôm qua em nhắc anh mười phút một lần.', w), undefined);
});

test('review: LED negations, questions, chat about colours and song titles', () => {
  for (const q of ['tắt nhấp nháy đi.', 'bỏ chế độ cầu vồng.', 'cho đèn không nháy nữa.'])
    assert.deepEqual(parseLedStyle(q), { effect: 'solid', mode: 'manual' }, q);
  for (const q of ['tắt đèn đỏ.', 'em có thích màu đỏ không', 'đèn màu đỏ có đẹp không', 'hôm nay anh mặc áo màu xanh.',
    'sao đèn lại nhấp nháy.', 'đèn giao thông màu đỏ thì phải dừng lại.', 'phát bài màu hồng.'])
    assert.equal(parseLedStyle(q), undefined, q);
  assert.equal(parseLedStyle('cầu vồng.', ['Cầu Vồng']), undefined, 'a catalogue title is music, not an effect');
  assert.deepEqual(parseLedStyle('độ sáng năm mươi phần trăm.'), { brightness: 127 });
  assert.deepEqual(parseLedStyle('do sang 50 phan tram'), { brightness: 127 });
});
