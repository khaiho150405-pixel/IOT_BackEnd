import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldInfo, foldVietnamese, describeWeather, isRainCode } from '../src/aiot/world';
import { AiotService } from '../src/aiot/aiot.service';

// 2026-11-19T08:33Z is 15:33 on Thursday 19/11/2026 in Asia/Ho_Chi_Minh (+07, no DST).
const AFTERNOON = new Date('2026-11-19T08:33:00Z');
const at = (iso: string) => () => new Date(iso);
const FAILED = 'Dạ em chưa lấy được thông tin thời tiết lúc này, đại ca kiểm tra mạng giúp em nhé.';
const WORLD_ENV = ['ASSISTANT_TIMEZONE', 'WEATHER_LAT', 'WEATHER_LON', 'WEATHER_PLACE', 'WEATHER_CITY',
  'WEATHER_CACHE_MS', 'WEATHER_TIMEOUT_MS'];

/** Saves and clears every variable WorldInfo reads (a developer .env must not leak in), restores after. */
function cleanWorldEnv(t: any) {
  const saved = Object.fromEntries(WORLD_ENV.map(name => [name, process.env[name]]));
  for (const name of WORLD_ENV) delete process.env[name];
  t.after(() => {
    for (const name of WORLD_ENV) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  });
}

/** Realistic Open-Meteo /v1/forecast body (timezone=Asia/Ho_Chi_Minh, forecast_days=3, local ISO times). */
function forecastBody(overrides: { currentCode?: number; humidity?: number | null; todayRain?: number; hourly?: Record<number, number> } = {}) {
  const days = ['2026-11-19', '2026-11-20', '2026-11-21'];
  const time: string[] = [], rain: number[] = [];
  // Today: a 90% shower at 10:00 (already past at 15:33), the afternoon peak is 75% at 16:00.
  const today: Record<number, number> = { 10: 90, 15: 40, 16: 75, 17: 60, ...(overrides.hourly ?? {}) };
  days.forEach((day, d) => {
    for (let h = 0; h < 24; h++) {
      time.push(`${day}T${String(h).padStart(2, '0')}:00`);
      rain.push(d === 0 ? today[h] ?? 20 : d === 1 ? (h >= 13 && h <= 17 ? 65 : 25) : 5);
    }
  });
  const current: any = {
    time: '2026-11-19T15:30', interval: 900, temperature_2m: 31.6, relative_humidity_2m: 66,
    apparent_temperature: 36.2, weather_code: overrides.currentCode ?? 3,
  };
  if (overrides.humidity === null) delete current.relative_humidity_2m;
  return {
    latitude: 10.875, longitude: 106.625, generationtime_ms: 0.05, utc_offset_seconds: 25200,
    timezone: 'Asia/Ho_Chi_Minh', timezone_abbreviation: 'GMT+7', elevation: 9,
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%',
      apparent_temperature: '°C', weather_code: 'wmo code' },
    current,
    hourly_units: { time: 'iso8601', precipitation_probability: '%' },
    hourly: { time, precipitation_probability: rain },
    daily_units: { time: 'iso8601', weather_code: 'wmo code', temperature_2m_max: '°C', temperature_2m_min: '°C',
      precipitation_probability_max: '%' },
    daily: {
      time: days, weather_code: [3, 61, 0], temperature_2m_max: [33.4, 30.2, 32.1], temperature_2m_min: [25.1, 24.6, 23.8],
      precipitation_probability_max: [overrides.todayRain ?? 80, 65, 10],
    },
  };
}

type Route = (url: string, init?: any) => Response | Promise<Response>;
/** Replaces globalThis.fetch for this test only; aborted signals reject like the real fetch. */
function mockFetch(t: any, route: Route) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const calls: string[] = [];
  globalThis.fetch = (async (url: any, init?: any) => {
    calls.push(String(url));
    if (init?.signal?.aborted) throw init.signal.reason;
    return route(String(url), init);
  }) as typeof fetch;
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const isForecast = (url: string) => url.startsWith('https://api.open-meteo.com/v1/forecast?');
const isGeocoding = (url: string) => url.startsWith('https://geocoding-api.open-meteo.com/v1/search?');

const signal = () => new AbortController().signal;

// ---------------------------------------------------------------------------
// 1. Time and date
// ---------------------------------------------------------------------------

test('time: spoken clock in the assistant time zone, with the right part of the day', t => {
  cleanWorldEnv(t);
  const reply = (iso: string, q = 'mấy giờ rồi.') => new WorldInfo(at(iso)).timeReply(q);
  assert.deepEqual(reply('2026-11-19T08:33:00Z'), { intent: 'time', reply: 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.' });
  assert.equal(reply('2026-11-19T08:00:00Z')?.reply, 'Dạ, bây giờ là đúng 3 giờ chiều đại ca ạ.');
  assert.equal(reply('2026-11-18T17:05:00Z')?.reply, 'Dạ, bây giờ là 12 giờ 5 phút đêm đại ca ạ.');
  assert.equal(reply('2026-11-19T05:00:00Z')?.reply, 'Dạ, bây giờ là đúng 12 giờ trưa đại ca ạ.');
  assert.equal(reply('2026-11-18T23:07:00Z', 'bây giờ là mấy giờ')?.reply, 'Dạ, bây giờ là 6 giờ 7 phút sáng đại ca ạ.');
  assert.equal(reply('2026-11-19T14:45:00Z', 'mấy giờ rồi em ơi')?.reply, 'Dạ, bây giờ là 9 giờ 45 phút tối đại ca ạ.');

  const world = new WorldInfo(() => AFTERNOON);
  const table: [number, number, string][] = [
    [0, 0, 'đúng 12 giờ đêm'], [3, 59, '3 giờ 59 phút đêm'], [4, 0, 'đúng 4 giờ sáng'], [10, 59, '10 giờ 59 phút sáng'],
    [11, 0, 'đúng 11 giờ trưa'], [12, 59, '12 giờ 59 phút trưa'], [13, 0, 'đúng 1 giờ chiều'], [17, 59, '5 giờ 59 phút chiều'],
    [18, 0, 'đúng 6 giờ tối'], [21, 59, '9 giờ 59 phút tối'], [22, 0, 'đúng 10 giờ đêm'], [23, 30, '11 giờ 30 phút đêm'],
  ];
  for (const [hour, minute, spoken] of table) assert.equal(world.spokenTime(hour, minute), spoken, `${hour}:${minute}`);
});

test('time: weekday and date, including month and year boundaries and yesterday/day after', t => {
  cleanWorldEnv(t);
  const ask = (iso: string, q: string) => new WorldInfo(at(iso)).timeReply(q)?.reply;
  assert.equal(ask('2026-11-19T08:33:00Z', 'hôm nay là thứ mấy.'),
    'Dạ, hôm nay là thứ Năm, ngày 19 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(ask('2026-11-19T08:33:00Z', 'hôm nay là ngày bao nhiêu'),
    'Dạ, hôm nay là thứ Năm, ngày 19 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(ask('2026-11-19T08:33:00Z', 'ngày mai là thứ mấy.'),
    'Dạ, ngày mai là thứ Sáu, ngày 20 tháng 11 năm 2026 đại ca ạ.');
  // Thursday 31/12/2026 17:00 local -> Friday 1/1/2027.
  assert.equal(ask('2026-12-31T10:00:00Z', 'ngày mai là thứ mấy'),
    'Dạ, ngày mai là thứ Sáu, ngày 1 tháng 1 năm 2027 đại ca ạ.');
  // 31/12/2026 23:30 local is still 16:30Z on the 31st: tomorrow is 1/1 too.
  assert.equal(ask('2026-12-31T16:30:00Z', 'ngày mai là ngày mấy'),
    'Dạ, ngày mai là thứ Sáu, ngày 1 tháng 1 năm 2027 đại ca ạ.');
  // Month boundary: Monday 30/11 -> Tuesday 1/12.
  assert.equal(ask('2026-11-30T03:00:00Z', 'ngày mai thứ mấy'), 'Dạ, ngày mai là thứ Ba, ngày 1 tháng 12 năm 2026 đại ca ạ.');
  // Yesterday across February (2027 is not a leap year), Sunday spelled "Chủ nhật".
  assert.equal(ask('2027-03-01T03:00:00Z', 'hôm qua là ngày mấy'),
    'Dạ, hôm qua là Chủ nhật, ngày 28 tháng 2 năm 2027 đại ca ạ.');
  assert.equal(ask('2026-11-19T08:33:00Z', 'ngày kia là thứ mấy'), 'Dạ, ngày kia là thứ Bảy, ngày 21 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(ask('2026-11-19T08:33:00Z', 'ngày mốt là ngày mấy'), 'Dạ, ngày kia là thứ Bảy, ngày 21 tháng 11 năm 2026 đại ca ạ.');
  // Time and date in one question.
  assert.equal(ask('2026-11-19T08:33:00Z', 'bây giờ mấy giờ, hôm nay thứ mấy'),
    'Dạ, bây giờ là 3 giờ 33 phút chiều, hôm nay là thứ Năm, ngày 19 tháng 11 năm 2026 đại ca ạ.');
});

test('time: a UTC instant that is already the next day in Asia/Ho_Chi_Minh uses the local day', t => {
  cleanWorldEnv(t);
  // 18:30Z on the 19th = 01:30 on Friday 20/11 in Vietnam.
  const world = new WorldInfo(at('2026-11-19T18:30:00Z'));
  assert.equal(world.timeReply('mấy giờ rồi.')?.reply, 'Dạ, bây giờ là 1 giờ 30 phút đêm đại ca ạ.');
  assert.equal(world.timeReply('hôm nay là ngày mấy')?.reply, 'Dạ, hôm nay là thứ Sáu, ngày 20 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(world.timeReply('ngày mai là thứ mấy')?.reply, 'Dạ, ngày mai là thứ Bảy, ngày 21 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(world.clockContext(), '1:30, thứ Sáu 20/11/2026');
});

test('time: clockContext and ASSISTANT_TIMEZONE override', t => {
  cleanWorldEnv(t);
  assert.equal(new WorldInfo(() => AFTERNOON).clockContext(), '15:33, thứ Năm 19/11/2026');
  assert.equal(new WorldInfo(at('2026-11-19T02:05:00Z')).clockContext(), '9:05, thứ Năm 19/11/2026');
  assert.equal(new WorldInfo(at('2026-11-18T17:00:00Z')).clockContext(), '0:00, thứ Năm 19/11/2026');
  process.env.ASSISTANT_TIMEZONE = 'Asia/Tokyo';
  const tokyo = new WorldInfo(() => AFTERNOON);
  assert.equal(tokyo.timeZone(), 'Asia/Tokyo');
  assert.equal(tokyo.timeReply('mấy giờ rồi')?.reply, 'Dạ, bây giờ là 5 giờ 33 phút chiều đại ca ạ.');
  process.env.ASSISTANT_TIMEZONE = '   ';
  assert.equal(tokyo.timeZone(), 'Asia/Ho_Chi_Minh', 'blank value falls back to Vietnam');
});

test('time: diacritic-free typed input is understood', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  assert.equal(foldVietnamese('Thời tiết Đà Nẵng'), 'thoi tiet da nang');
  assert.equal(world.timeReply('may gio roi')?.reply, 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.');
  assert.equal(world.timeReply('Bay gio la may gio?')?.reply, 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.');
  assert.equal(world.timeReply('hom nay la thu may')?.reply, 'Dạ, hôm nay là thứ Năm, ngày 19 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(world.timeReply('ngay mai la ngay may')?.reply, 'Dạ, ngày mai là thứ Sáu, ngày 20 tháng 11 năm 2026 đại ca ạ.');
  assert.equal(world.timeReply('what time is it?')?.reply, 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.');
});

test('time: timers, alarms, weather and ordinary chat are not answered as the clock', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  for (const input of [
    'hẹn giờ 5 phút.', 'hẹn giờ 5 phút sau nhắc anh mấy giờ', 'đặt báo thức 6 giờ sáng', 'nhắc anh lúc mấy giờ uống thuốc',
    'hen gio 5 phut', 'mấy giờ thì mưa', 'mấy giờ trời tạnh mưa', 'kể chuyện cười đi', 'bật đèn lên', 'tắt đèn đi',
    'hôm nay anh mệt quá', 'nhiệt độ phòng bao nhiêu', 'ba cộng bốn bằng mấy', 'phát bài mưa rơi', '',
  ]) {
    assert.equal(world.timeReply(input), undefined, input);
  }
});

test('time: "what time tomorrow does X" is not answered with tomorrow\'s date',
  t => {
    cleanWorldEnv(t);
    const world = new WorldInfo(() => AFTERNOON);
    assert.equal(world.timeReply('mai mấy giờ có trận bóng đá'), undefined);
  });

// ---------------------------------------------------------------------------
// 2. Weather detection
// ---------------------------------------------------------------------------

test('weather detection: real weather questions (PhoWhisper and typed forms)', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  for (const input of [
    'thời tiết hôm nay thế nào.', 'hôm nay có mưa không.', 'ngày mai trời có mưa không', 'ngoài trời bao nhiêu độ',
    'thoi tiet ngay mai the nao', 'Thời tiết hôm nay thế nào?', 'dự báo thời tiết ngày mai', 'chiều nay có mưa không',
    'có cần mang áo mưa không', 'ra đường có cần mang ô không', 'tối nay trời có lạnh không', 'hôm nay trời nắng không',
    'mai có bão không', 'hom nay troi co mua khong', 'ngay mai troi co lanh khong', 'ngoai troi bao nhieu do',
    'is it going to rain today', "what's the weather like", 'do I need an umbrella',
  ]) {
    assert.equal(world.isWeatherQuestion(input), true, input);
  }
});

test('weather detection: room sensor, music, light, chat and "mua" (buy) are not weather', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  for (const input of [
    'nhiệt độ phòng bao nhiêu', 'nhiệt độ phòng bao nhiêu.', 'phòng có nóng không', 'phòng có nóng không?', 'độ ẩm bao nhiêu',
    'nhiệt độ trong phòng bao nhiêu', 'trong nhà có lạnh không', 'nhiet do phong bao nhieu', 'phong co nong khong',
    'phát bài mưa rơi', 'mở bài hát mưa rơi', 'phát nhạc mưa', 'mở ca khúc mưa trên phố huế',
    'bật đèn lên', 'tắt đèn đi', 'kể chuyện cười đi', 'hôm nay trời đẹp quá', 'hôm nay anh mệt quá', 'mấy giờ rồi',
    'mua cho anh cái bánh', 'mua cho anh cai banh', 'hom nay co mua khong' /* typed: mua = buy */, 'đi mua đồ ăn', 'ba cộng bốn bằng mấy', '',
  ]) {
    assert.equal(world.isWeatherQuestion(input), false, input);
  }
});

test('weather detection: a song title with "mưa" but no "bài/nhạc" word stays a music request',
  t => {
    cleanWorldEnv(t);
    const world = new WorldInfo(() => AFTERNOON);
    assert.equal(world.isWeatherQuestion('phát mưa rơi'), false);
    assert.equal(world.isWeatherQuestion('mở bản mưa rơi đi'), false);
  });

test('weather detection: chat about rain is not a forecast request',
  t => {
    cleanWorldEnv(t);
    const world = new WorldInfo(() => AFTERNOON);
    assert.equal(world.isWeatherQuestion('kể chuyện về cơn mưa đi'), false);
    assert.equal(world.isWeatherQuestion('làm thơ về mưa'), false);
  });

test('weather detection: folded words that are not weather words ("bao nhieu", "mat dien", "mua" = buy)',
  t => {
    cleanWorldEnv(t);
    const world = new WorldInfo(() => AFTERNOON);
    assert.equal(world.isWeatherQuestion('ngay mai bao nhieu nguoi den'), false);
    assert.equal(world.isWeatherQuestion('hom nay mat dien roi'), false);
    assert.equal(world.isWeatherQuestion('mai mua banh cho anh'), false);
  });

test('weather codes are described and rain codes recognised', () => {
  assert.equal(describeWeather(0), 'trời quang đãng');
  assert.equal(describeWeather(3), 'trời nhiều mây');
  assert.equal(describeWeather(61), 'có mưa nhỏ');
  assert.equal(describeWeather(81), 'có mưa rào');
  assert.equal(describeWeather(95), 'có giông');
  assert.equal(describeWeather(-1), 'thời tiết bình thường');
  for (const code of [51, 61, 63, 65, 80, 81, 82, 95, 99]) assert.equal(isRainCode(code), true, String(code));
  for (const code of [0, 1, 2, 3, 45, 48, 71, 77]) assert.equal(isRainCode(code), false, String(code));
});

// ---------------------------------------------------------------------------
// 3. Weather replies from a mocked Open-Meteo forecast
// ---------------------------------------------------------------------------

test('weather reply: general, rain, temperature, tomorrow and day after from the forecast', async t => {
  cleanWorldEnv(t);
  const calls = mockFetch(t, url => isForecast(url) ? json(forecastBody()) : json({}, 404));
  const world = new WorldInfo(() => AFTERNOON);
  const ask = async (q: string) => (await world.weatherReply(q, signal()))?.reply;

  assert.equal(await ask('thời tiết hôm nay thế nào.'),
    'Dạ, ở Thành phố Hồ Chí Minh bây giờ trời nhiều mây, 32 độ, cảm giác như 36 độ. ' +
    'Hôm nay từ 25 đến 33 độ, khả năng mưa 75 phần trăm, đại ca nhớ mang áo mưa nhé.'); // rest of today only
  // Peak hour ignores the 90% at 10:00 that is already past.
  assert.equal(await ask('hôm nay có mưa không.'),
    'Dạ, hôm nay ở Thành phố Hồ Chí Minh khả năng mưa 75 phần trăm, dễ mưa nhất khoảng 4 giờ chiều, đại ca nhớ mang áo mưa nhé.');
  assert.equal(await ask('ngoài trời bao nhiêu độ'),
    'Dạ, ngoài trời ở Thành phố Hồ Chí Minh đang 32 độ, cảm giác như 36 độ, độ ẩm 66 phần trăm. Hôm nay cao nhất 33 độ.');
  assert.equal(await ask('tối nay trời có lạnh không'),
    'Dạ, ngoài trời ở Thành phố Hồ Chí Minh đang 32 độ, cảm giác như 36 độ, độ ẩm 66 phần trăm. Hôm nay cao nhất 33 độ.');
  // A rain question about tomorrow also names the likeliest hour (65% from 13:00 in the fixture).
  assert.equal(await ask('ngày mai trời có mưa không'),
    'Dạ, ngày mai ở Thành phố Hồ Chí Minh có mưa nhỏ, khả năng mưa 65 phần trăm, dễ mưa nhất khoảng 1 giờ chiều, đại ca nhớ mang áo mưa nhé.');
  assert.equal(await ask('thoi tiet ngay mai the nao'),
    'Dạ, ngày mai ở Thành phố Hồ Chí Minh có mưa nhỏ, nhiệt độ từ 25 đến 30 độ, khả năng mưa 65 phần trăm, đại ca nhớ mang áo mưa nhé.');
  assert.equal(await ask('ngày mốt thời tiết thế nào'),
    'Dạ, ngày kia ở Thành phố Hồ Chí Minh trời quang đãng, nhiệt độ từ 24 đến 32 độ, khả năng mưa 10 phần trăm.');
  assert.equal(await world.weatherReply('nhiệt độ phòng bao nhiêu', signal()), undefined);
  assert.equal(await world.weatherReply('mấy giờ rồi', signal()), undefined);

  // One forecast request served every question (10-minute cache), with the expected query.
  assert.equal(calls.length, 1);
  const query = new URL(calls[0]).searchParams;
  assert.equal(query.get('latitude'), '10.8231');
  assert.equal(query.get('longitude'), '106.6297');
  assert.equal(query.get('timezone'), 'Asia/Ho_Chi_Minh');
  assert.equal(query.get('forecast_days'), '3');
  assert.match(query.get('current')!, /weather_code/);
  assert.equal(query.get('hourly'), 'precipitation_probability');
  assert.match(query.get('daily')!, /precipitation_probability_max/);
});

test('weather reply: rain focus when it is raining now, and when rain is unlikely', async t => {
  cleanWorldEnv(t);
  let body: any = forecastBody({ currentCode: 61 });
  mockFetch(t, () => json(body));
  const raining = new WorldInfo(() => AFTERNOON);
  assert.equal((await raining.weatherReply('hôm nay có mưa không.', signal()))?.reply,
    'Dạ, ở Thành phố Hồ Chí Minh bây giờ đang có mưa nhỏ đó đại ca, nhớ mang áo mưa nhé.');

  body = forecastBody({ currentCode: 1, todayRain: 15, hourly: { 10: 15, 15: 10, 16: 15, 17: 10 } });
  const dry = new WorldInfo(() => AFTERNOON);
  assert.equal((await dry.weatherReply('hôm nay có mưa không', signal()))?.reply,
    'Dạ, hôm nay ở Thành phố Hồ Chí Minh khả năng mưa 20 phần trăm, chắc không mưa đâu ạ.');

  body = forecastBody({ currentCode: 2, todayRain: 45, hourly: { 15: 20, 16: 30, 17: 45, 19: 35 } });
  const scattered = new WorldInfo(() => AFTERNOON);
  assert.equal((await scattered.weatherReply('có cần mang áo mưa không', signal()))?.reply,
    'Dạ, hôm nay ở Thành phố Hồ Chí Minh khả năng mưa 45 phần trăm, dễ mưa nhất khoảng 5 giờ chiều, có thể có mưa rải rác.');

  // No daily precipitation probability at all.
  body = forecastBody();
  body.daily.precipitation_probability_max = [null, null, null];
  body.hourly.precipitation_probability = body.hourly.precipitation_probability.map(() => null);
  const unknown = new WorldInfo(() => AFTERNOON);
  assert.equal((await unknown.weatherReply('hôm nay có mưa không', signal()))?.reply,
    'Dạ, em chưa có dự báo mưa hôm nay ở Thành phố Hồ Chí Minh.');
});

test('weather reply: the forecast day follows the local date, not the first array entry', async t => {
  cleanWorldEnv(t);
  // 01:30 on the 20th locally: Open-Meteo already starts at the 20th, so "hôm nay" must be index 0 again,
  // but a forecast still starting at the 19th must use index 1.
  mockFetch(t, () => json(forecastBody()));
  const world = new WorldInfo(at('2026-11-19T18:30:00Z'));
  assert.equal((await world.weatherReply('thời tiết hôm nay thế nào', signal()))?.reply,
    'Dạ, ở Thành phố Hồ Chí Minh bây giờ trời nhiều mây, 32 độ, cảm giác như 36 độ. ' +
    'Hôm nay từ 25 đến 30 độ, khả năng mưa 65 phần trăm, đại ca nhớ mang áo mưa nhé.');
  assert.equal((await world.weatherReply('ngày mai thời tiết thế nào', signal()))?.reply,
    'Dạ, ngày mai ở Thành phố Hồ Chí Minh trời quang đãng, nhiệt độ từ 24 đến 32 độ, khả năng mưa 10 phần trăm.');
});

test('weather reply: network failure, HTTP error and incomplete body give the fixed apology', async t => {
  cleanWorldEnv(t);
  const warn = console.warn; console.warn = () => {}; t.after(() => { console.warn = warn; });
  let mode: 'throw' | 'http' | 'empty' = 'throw';
  const calls = mockFetch(t, () => {
    if (mode === 'throw') throw new TypeError('fetch failed');
    if (mode === 'http') return json({ error: true, reason: 'boom' }, 502);
    return json({ current: {}, daily: { time: [] } });
  });
  for (const m of ['throw', 'http', 'empty'] as const) {
    mode = m;
    const world = new WorldInfo(() => AFTERNOON);
    assert.deepEqual(await world.weatherReply('hôm nay có mưa không.', signal()), { intent: 'weather', reply: FAILED }, m);
  }
  assert.equal(calls.length, 3);
});

test('weather reply: a cancelled turn rejects instead of answering "no network"', async t => {
  cleanWorldEnv(t);
  mockFetch(t, () => json(forecastBody()));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(new WorldInfo(() => AFTERNOON).weatherReply('hôm nay có mưa không', controller.signal));
});

test('weather cache: within TTL no refetch, concurrent callers share one request, stale forecast survives a blip', async t => {
  cleanWorldEnv(t);
  const warn = console.warn; console.warn = () => {}; t.after(() => { console.warn = warn; });
  let fail = false;
  const calls = mockFetch(t, () => {
    if (fail) throw new TypeError('fetch failed');
    return json(forecastBody());
  });
  const world = new WorldInfo(() => AFTERNOON);
  const [a, b] = await Promise.all([
    world.weatherReply('hôm nay có mưa không', signal()), world.weatherReply('thời tiết hôm nay thế nào', signal()),
  ]);
  assert.equal(a?.intent, 'weather'); assert.equal(b?.intent, 'weather');
  assert.equal(calls.length, 1, 'concurrent questions share the pending request');
  await world.weatherReply('ngoài trời bao nhiêu độ', signal());
  assert.equal(calls.length, 1, 'second call within the TTL is served from cache');

  // TTL expired and the network fails: the recent (< 3 h) forecast is used instead of the apology.
  process.env.WEATHER_CACHE_MS = '1';
  await new Promise(resolve => setTimeout(resolve, 5));
  fail = true;
  assert.equal((await world.weatherReply('hôm nay có mưa không', signal()))?.reply,
    'Dạ, hôm nay ở Thành phố Hồ Chí Minh khả năng mưa 75 phần trăm, dễ mưa nhất khoảng 4 giờ chiều, đại ca nhớ mang áo mưa nhé.');
  assert.equal(calls.length, 2, 'an expired cache does try the network');

  // Network back: fresh data replaces the cache.
  fail = false;
  await new Promise(resolve => setTimeout(resolve, 5));
  await world.weatherReply('hôm nay có mưa không', signal());
  assert.equal(calls.length, 3);
});

test('weather location: WEATHER_LAT/LON (+ WEATHER_PLACE) skip geocoding', async t => {
  cleanWorldEnv(t);
  const calls = mockFetch(t, url => isForecast(url) ? json(forecastBody()) : json({}, 404));
  process.env.WEATHER_LAT = '21.0285';
  process.env.WEATHER_LON = '105.8542';
  process.env.WEATHER_PLACE = 'Hà Nội';
  assert.match((await new WorldInfo(() => AFTERNOON).weatherReply('thời tiết hôm nay thế nào', signal()))!.reply, /^Dạ, ở Hà Nội bây giờ/);
  delete process.env.WEATHER_PLACE;
  assert.match((await new WorldInfo(() => AFTERNOON).weatherReply('thời tiết hôm nay thế nào', signal()))!.reply, /^Dạ, ở chỗ đại ca bây giờ/);
  assert.equal(calls.filter(isGeocoding).length, 0);
  const query = new URL(calls[0]).searchParams;
  assert.equal(query.get('latitude'), '21.0285');
  assert.equal(query.get('longitude'), '105.8542');
  // A non-numeric coordinate is ignored, falling back to the default city.
  process.env.WEATHER_LAT = 'abc';
  assert.match((await new WorldInfo(() => AFTERNOON).weatherReply('thời tiết hôm nay thế nào', signal()))!.reply,
    /^Dạ, ở Thành phố Hồ Chí Minh bây giờ/);
});

test('weather location: WEATHER_CITY is geocoded once, and a failed lookup is retried', async t => {
  cleanWorldEnv(t);
  const warn = console.warn; console.warn = () => {}; t.after(() => { console.warn = warn; });
  process.env.WEATHER_CITY = 'Đà Nẵng';
  let found = false;
  const calls = mockFetch(t, url => {
    if (isGeocoding(url)) {
      return json(found ? { results: [{ id: 1583992, name: 'Đà Nẵng', latitude: 16.06778, longitude: 108.22083,
        country_code: 'VN', timezone: 'Asia/Ho_Chi_Minh' }], generationtime_ms: 0.4 } : { generationtime_ms: 0.4 });
    }
    if (isForecast(url)) return json(forecastBody());
    throw new Error(`unexpected URL ${url}`);
  });
  const world = new WorldInfo(() => AFTERNOON);

  // City not found: apology, nothing fetched for the forecast.
  assert.equal((await world.weatherReply('thời tiết hôm nay thế nào', signal()))?.reply, FAILED);
  assert.equal(calls.filter(isForecast).length, 0);

  found = true;
  const reply = (await world.weatherReply('thời tiết hôm nay thế nào', signal()))?.reply;
  assert.match(reply!, /^Dạ, ở Đà Nẵng bây giờ trời nhiều mây/);
  await world.weatherReply('ngày mai có mưa không', signal());
  const geocoding = calls.filter(isGeocoding);
  assert.equal(geocoding.length, 2, 'failed lookup retried once, the hit is then cached');
  const geoQuery = new URL(geocoding[1]).searchParams;
  assert.equal(geoQuery.get('name'), 'Đà Nẵng');
  assert.equal(geoQuery.get('count'), '1');
  assert.equal(geoQuery.get('language'), 'vi');
  const forecasts = calls.filter(isForecast);
  assert.equal(forecasts.length, 1);
  assert.equal(new URL(forecasts[0]).searchParams.get('latitude'), '16.06778');
  assert.equal(new URL(forecasts[0]).searchParams.get('longitude'), '108.22083');

  // WEATHER_PLACE renames the geocoded city.
  process.env.WEATHER_PLACE = 'nhà mình';
  const renamed = new WorldInfo(() => AFTERNOON);
  assert.match((await renamed.weatherReply('thời tiết hôm nay thế nào', signal()))!.reply, /^Dạ, ở nhà mình bây giờ/);
});

test('weather location: env cleanup leaves no WEATHER_* behind', () => {
  // Runs after the tests above; each restored the variables to their original (unset in CI) state.
  for (const name of WORLD_ENV) assert.notEqual(process.env[name], 'Đà Nẵng');
  assert.notEqual(process.env.WEATHER_LAT, '21.0285');
  assert.notEqual(process.env.WEATHER_CACHE_MS, '1');
});

test('weather reply: a forecast without humidity does not say "NaN"',
  async t => {
    cleanWorldEnv(t);
    mockFetch(t, () => json(forecastBody({ humidity: null })));
    const reply = (await new WorldInfo(() => AFTERNOON).weatherReply('ngoài trời bao nhiêu độ', signal()))!.reply;
    assert.doesNotMatch(reply, /NaN/);
  });

// ---------------------------------------------------------------------------
// 4. Integration with AiotService (local provider)
// ---------------------------------------------------------------------------

function useLocalWorld(t: any) {
  cleanWorldEnv(t);
  const provider = process.env.AI_PROVIDER, ollamaUrl = process.env.OLLAMA_URL, whisper = process.env.LOCAL_WHISPER_MODEL;
  t.after(() => {
    if (provider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = provider;
    if (ollamaUrl === undefined) delete process.env.OLLAMA_URL; else process.env.OLLAMA_URL = ollamaUrl;
    if (whisper === undefined) delete process.env.LOCAL_WHISPER_MODEL; else process.env.LOCAL_WHISPER_MODEL = whisper;
  });
  process.env.AI_PROVIDER = 'ollama';
  process.env.OLLAMA_URL = 'http://ollama.test';
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  t.after(() => { console.log = log; console.warn = warn; });
  const state = { model: { intent: 'chat', reply: 'Dạ.', trackId: '' } as any, ollama: 0, weather: 0,
    lastBody: undefined as any, weatherDown: false, transcript: '' };
  mockFetch(t, (url, init) => {
    if (isForecast(url)) {
      state.weather++;
      if (state.weatherDown) throw new TypeError('fetch failed');
      return json(forecastBody());
    }
    if (url.endsWith('/transcribe')) return json({ text: state.transcript, language: 'vi', confidence: 0.95 });
    if (url === 'http://ollama.test/api/chat') {
      state.ollama++;
      state.lastBody = JSON.parse(init.body);
      return json({ message: { content: JSON.stringify(state.model) } });
    }
    throw new Error(`unexpected URL ${url}`);
  });
  const ai = new AiotService();
  (ai as any).world = new WorldInfo(() => AFTERNOON);
  return { ai, state };
}

test('integration: time and weather questions are answered without Ollama', async t => {
  const { ai, state } = useLocalWorld(t);
  const sensor = { temperature: 27.4, humidity: 61.2, receivedAt: Date.now() };

  const time = await ai.analyzeText('mấy giờ rồi.', sensor, [], [], signal(), true);
  assert.deepEqual(time, { transcript: 'mấy giờ rồi.', language: 'vi', intent: 'time',
    reply: 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.', trackId: '' });
  const date = await ai.analyzeText('hôm nay là thứ mấy', sensor, [], [], signal());
  assert.equal(date.intent, 'time');
  assert.equal(date.reply, 'Dạ, hôm nay là thứ Năm, ngày 19 tháng 11 năm 2026 đại ca ạ.');

  const rain = await ai.analyzeText('hôm nay có mưa không.', sensor, [], [], signal());
  assert.equal(rain.intent, 'weather');
  assert.equal(rain.reply,
    'Dạ, hôm nay ở Thành phố Hồ Chí Minh khả năng mưa 75 phần trăm, dễ mưa nhất khoảng 4 giờ chiều, đại ca nhớ mang áo mưa nhé.');
  assert.equal((await ai.analyzeText('thoi tiet ngay mai the nao', sensor, [], [], signal())).intent, 'weather');
  assert.equal(state.ollama, 0, 'time and weather never reach Qwen');
  assert.equal(state.weather, 1);

  // Voice path: a PhoWhisper transcript goes through the same shortcut.
  process.env.LOCAL_WHISPER_MODEL = '../models/phowhisper-base-ct2';
  state.transcript = 'mấy giờ rồi.';
  const spoken = await ai.analyze(Buffer.alloc(3200), sensor, [], [], signal());
  assert.equal(spoken.intent, 'time');
  assert.equal(spoken.reply, 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.');
  assert.equal(state.ollama, 0);

  // Weather service down: still answered in code (no invented forecast from Qwen).
  const fresh = new WorldInfo(() => AFTERNOON);
  (ai as any).world = fresh;
  state.weatherDown = true;
  const down = await ai.analyzeText('ngày mai trời có mưa không', sensor, [], [], signal());
  assert.deepEqual([down.intent, down.reply], ['weather', FAILED]);
  assert.equal(state.ollama, 0);
});

test('integration: room sensor, light, music and chat still reach Ollama with the current time', async t => {
  const { ai, state } = useLocalWorld(t);
  const sensor = { temperature: 27.4, humidity: 61.2, receivedAt: Date.now() };

  state.model = { intent: 'environment', reply: 'Phòng 35 độ.', trackId: '' };
  const room = await ai.analyzeText('nhiệt độ phòng bao nhiêu', sensor, [], [], signal(), false);
  assert.equal(room.intent, 'environment');
  assert.equal(room.reply, 'Em đo được 27,4 độ C, độ ẩm 61,2 phần trăm, đại ca.');
  assert.equal(state.ollama, 1);
  assert.equal(state.weather, 0, 'room questions never call Open-Meteo');

  for (const question of ['phòng có nóng không', 'độ ẩm bao nhiêu']) {
    const before: number = state.ollama;
    assert.equal((await ai.analyzeText(question, sensor, [], [], signal())).intent, 'environment', question);
    assert.equal(state.ollama, before + 1, question);
  }

  state.model = { intent: 'led_on', reply: 'Dạ.', trackId: '' };
  assert.equal((await ai.analyzeText('bật đèn lên', sensor, [], [], signal(), false)).intent, 'led_on');
  const tracks = [{ id: 'mua-roi', title: 'Mưa rơi' }];
  state.model = { intent: 'music_play', reply: 'Ok', trackId: 'mua-roi' };
  const play = await ai.analyzeText('phát bài mưa rơi', sensor, [], tracks, signal());
  assert.deepEqual([play.intent, play.trackId], ['music_play', 'mua-roi']);
  state.model = { intent: 'chat', reply: 'Dạ, con cá nào không biết bơi? Con cá nướng đó đại ca!', trackId: '' };
  assert.equal((await ai.analyzeText('kể chuyện cười đi', sensor, [], [], signal())).intent, 'chat');
  // Spoken arithmetic still wins before the world shortcuts.
  const ollamaBefore: number = state.ollama;
  assert.equal((await ai.analyzeText('ba cộng bốn bằng mấy', sensor, [], [], signal())).reply, 'Dạ, 3 cộng 4 bằng 7 đại ca ạ.');
  assert.equal(state.ollama, ollamaBefore);
  assert.equal(state.weather, 0, 'none of these asked for the weather');
});

test('integration: the Ollama turn message carries THỜI GIAN HIỆN TẠI and the prompt forbids invented weather', async t => {
  const { ai, state } = useLocalWorld(t);
  const sensor = { temperature: 27.4, humidity: 61.2, receivedAt: Date.now() };
  state.model = { intent: 'environment', reply: 'x', trackId: '' };
  await ai.analyzeText('nhiệt độ phòng bao nhiêu', sensor, [], [], signal(), true);
  const messages = state.lastBody.messages;
  const last = messages.at(-1);
  assert.equal(last.role, 'user');
  assert.match(last.content, /^THỜI GIAN HIỆN TẠI: 15:33, thứ Năm 19\/11\/2026\.\n/);
  assert.match(last.content, /NGƯỜI DÙNG NÓI: "nhiệt độ phòng bao nhiêu"/);
  assert.match(last.content, /27\.4 độ C/);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /Giờ và ngày lấy đúng theo THỜI GIAN HIỆN TẠI/);
  assert.match(messages[0].content, /Không bịa thời tiết ngoài trời/);
  assert.doesNotMatch(messages[0].content, /THỜI GIAN HIỆN TẠI: \d/, 'the clock stays out of the cached system prompt');
  // The clock in the turn message follows the injected clock (local next day after 17:00Z).
  (ai as any).world = new WorldInfo(at('2026-11-19T18:30:00Z'));
  state.model = { intent: 'chat', reply: 'Dạ em khỏe ạ.', trackId: '' };
  await ai.analyzeText('em khỏe không', sensor, [], [], signal());
  assert.match(state.lastBody.messages.at(-1).content, /^THỜI GIAN HIỆN TẠI: 1:30, thứ Sáu 20\/11\/2026\./);
});

// ---------------------------------------------------------------------------
// 5. Regressions found by the adversarial review (strict recognition, robustness)
// ---------------------------------------------------------------------------

test('review: commands, songs, poems and knowledge questions are left to Qwen', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  const titles = ['Mưa Tháng Sáu', 'Cơn Mưa Ngang Qua'];
  for (const input of [
    'trời mưa rồi, bật đèn lên đi.', 'hôm nay nóng quá, tắt đèn đi.', 'phát mưa tháng sáu đi.', 'mở cơn mưa ngang qua.',
    'cho anh nghe cơn mưa ngang qua', 'làm thơ về mưa đi.', 'kể chuyện về cơn bão đi.', 'nhiệt độ hôm nay bao nhiêu.',
    'hôm nay có lạnh không.', 'trời ơi nóng quá', 'hom nay mat dien roi', 'ngay mai mua gi an', 'ngay mai bao nhieu nguoi den',
    'hom nay may gio roi',
  ]) assert.equal(world.isWeatherQuestion(input, titles), false, input);
  for (const input of [
    'bác hồ sinh năm bao nhiêu.', 'việt nam độc lập năm mấy.', 'tết trung thu là tháng mấy.', 'một ngày có bao nhiêu giờ.',
    'ở mỹ bây giờ là mấy giờ.', 'bật đèn lúc mấy giờ.', 'chị mai ơi mấy giờ rồi.', 'mai mấy giờ có trận bóng đá',
    'anh đi học lúc mấy giờ.', 'hôm nay mùng mấy âm lịch.', 'hẹn giờ 5 phút', 'mấy giờ thì mưa',
  ]) assert.equal(world.timeReply(input), undefined, input);
});

test('review: clear clock questions with fillers and folded text still work', t => {
  cleanWorldEnv(t);
  const world = new WorldInfo(() => AFTERNOON);
  for (const input of ['hom nay may gio roi', 'em ơi mấy giờ rồi ạ?', 'cho anh hỏi bây giờ là mấy giờ', 'mấy giờ rồi em'])
    assert.equal(world.timeReply(input)?.reply, 'Dạ, bây giờ là 3 giờ 33 phút chiều đại ca ạ.', input);
  assert.equal(world.timeReply('năm nay là năm mấy')?.reply, 'Dạ, năm nay là năm 2026 đại ca ạ.');
  assert.equal(world.timeReply('bây giờ là tháng mấy')?.reply, 'Dạ, bây giờ là tháng 11 năm 2026 đại ca ạ.');
  assert.equal(world.timeReply('hôm kia là thứ mấy')?.reply, 'Dạ, hôm kia là thứ Ba, ngày 17 tháng 11 năm 2026 đại ca ạ.');
});

test('review: an invalid ASSISTANT_TIMEZONE falls back to Vietnam instead of throwing', t => {
  cleanWorldEnv(t);
  process.env.ASSISTANT_TIMEZONE = 'UTC+7';
  const world = new WorldInfo(() => AFTERNOON);
  assert.equal(world.clockContext(), '15:33, thứ Năm 19/11/2026');
});

test('review: one aborted turn does not fail another turn sharing the forecast request', async t => {
  cleanWorldEnv(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const calls = mockFetch(t, async () => { await gate; return json(forecastBody()); });
  const world = new WorldInfo(() => AFTERNOON);
  const first = new AbortController();
  const a = world.weatherReply('thời tiết hôm nay thế nào', first.signal);
  const b = world.weatherReply('thời tiết hôm nay thế nào', signal());
  first.abort(new Error('barge-in'));
  release();
  await assert.rejects(a);
  assert.match((await b)!.reply, /Thành phố Hồ Chí Minh bây giờ trời nhiều mây/);
  assert.equal(calls.length, 1);
});

test('review: a forecast cached before midnight is refetched for the new day, never clamped', async t => {
  cleanWorldEnv(t);
  let now = new Date('2026-11-19T16:58:00Z'); // 23:58 on the 19th
  let fetched = 0;
  mockFetch(t, () => {
    fetched++;
    const body: any = forecastBody();
    if (fetched > 1) body.daily.time = ['2026-11-20', '2026-11-21', '2026-11-22'];
    return json(body);
  });
  const world = new WorldInfo(() => now);
  await world.weatherReply('thời tiết hôm nay thế nào', signal());
  now = new Date('2026-11-19T17:03:00Z'); // 00:03 on the 20th, inside the 10 min TTL
  const reply = (await world.weatherReply('thời tiết ngày kia thế nào', signal()))!.reply;
  assert.equal(fetched, 2, 'the cached 19-21/11 forecast does not cover 22/11, so it is refetched');
  assert.match(reply, /^Dạ, ngày kia ở Thành phố Hồ Chí Minh/);
});

test('review: unsupported spans get an honest answer, not today\'s forecast', async t => {
  cleanWorldEnv(t);
  const calls = mockFetch(t, () => json(forecastBody()));
  const world = new WorldInfo(() => AFTERNOON);
  for (const q of ['hôm qua có mưa không', 'cuối tuần này có mưa không']) {
    assert.equal((await world.weatherReply(q, signal()))?.reply,
      'Dạ em chỉ xem được dự báo cho hôm nay, ngày mai và ngày kia thôi đại ca ạ.', q);
  }
  assert.equal(calls.length, 0);
});

test('review: "tối nay" only looks at 18-22h', async t => {
  cleanWorldEnv(t);
  mockFetch(t, () => json(forecastBody({ hourly: { 16: 75, 18: 10, 19: 35, 20: 25, 21: 10 } })));
  const reply = (await new WorldInfo(() => AFTERNOON).weatherReply('tối nay có mưa không', signal()))!.reply;
  assert.equal(reply, 'Dạ, tối nay ở Thành phố Hồ Chí Minh khả năng mưa 35 phần trăm, dễ mưa nhất khoảng 7 giờ tối, có thể có mưa rải rác.');
});
