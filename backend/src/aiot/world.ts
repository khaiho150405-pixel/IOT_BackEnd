/**
 * Real-world facts for the voice assistant: the current time/date and the weather.
 *
 * qwen2.5:3b has no clock and no weather data, so "mấy giờ rồi" or "mai có mưa
 * không" used to get invented answers. These questions are recognised here in
 * code (like spoken arithmetic) and answered from the system clock and from
 * Open-Meteo (free, no API key).
 *
 * Recognition is deliberately STRICT: only sentences that are clearly a
 * "what time/date is it now" or a weather question are answered here. Anything
 * else (commands, songs, poems, history questions, the room sensor...) returns
 * undefined and goes to Qwen, which also receives the current clock.
 */

export type WorldAnswer = { intent: 'time' | 'weather'; reply: string };

type Forecast = {
  fetchedAt: number;
  current: { temperature: number; apparent: number; humidity: number; code: number };
  hourly: { time: string[]; rain: (number | null)[] };
  daily: { time: string[]; code: number[]; max: number[]; min: number[]; rain: (number | null)[] };
};
type Place = { latitude: number; longitude: number; place: string };

const WEEKDAYS = ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'];
const DEFAULT_ZONE = 'Asia/Ho_Chi_Minh';

/** Removes Vietnamese diacritics: "Thời tiết" -> "thoi tiet". */
export function foldVietnamese(text: string): string {
  return text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
}

// Politeness/filler words that do not change what is asked ("em ơi, mấy giờ rồi ạ?").
const FILLERS = 'em ơi|ơi|đại ca|cho (?:anh|em|tôi|mình|tớ|chị) hỏi|(?:anh|em|tôi|mình|chị) (?:hỏi|muốn biết)|hỏi|xem|' +
  'giúp (?:anh|em|tôi|mình|chị)|giúp|với|ạ|vậy|nhỉ|thế|à|nhé|hả|hở|đó|đấy|nào|please|hey|oke|ok';

/**
 * Phrase matcher. Patterns are written with diacritics; when the input has none
 * (typed text) the folded pattern is used instead. JS \b is ASCII-only, so
 * Unicode letter look-arounds mark the word edges.
 */
export function matcher(input: string) {
  // ":" between digits is a clock ("6:30"); elsewhere punctuation becomes a space.
  const lower = input.toLocaleLowerCase('vi').normalize('NFC').replace(/(?<!\d):|:(?!\d)/g, ' ')
    .replace(/[.,!?;"“”'’]+/g, ' ').replace(/\s+/g, ' ').trim();
  const accented = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/.test(lower);
  const text = accented ? lower : foldVietnamese(lower);
  const source = (pattern: string) => (accented ? pattern : foldVietnamese(pattern));
  const word = (pattern: string) => `(?<![\\p{L}\\p{N}])(?:${source(pattern)})(?![\\p{L}\\p{N}])`;
  // Fillers anywhere, plus a vocative "em"/"anh" at either end ("mấy giờ rồi em").
  // Folded "đó" would also delete "độ" ("do sang" = độ sáng), so it is only a filler with accents.
  const core = text.replace(new RegExp(word(accented ? FILLERS : FILLERS.replace('đó|', '')), 'gu'), ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:em|anh|chị)\s+|\s+(?:em|anh|chị)$/u, '').trim();
  return {
    accented, text, core,
    has: (pattern: string) => new RegExp(word(pattern), 'u').test(text),
    /** Consumes `pattern` at the start of `rest`; returns the remainder or undefined. */
    eat: (rest: string, pattern: string) => {
      const hit = new RegExp(`^(?:${source(pattern)})(?![\\p{L}\\p{N}])\\s*`, 'u').exec(rest);
      return hit ? rest.slice(hit[0].length) : undefined;
    },
  };
}

/** WMO weather code -> Vietnamese phrase that reads well after "bây giờ" / "ngày mai". */
export function describeWeather(code: number): string {
  if (code === 0) return 'trời quang đãng';
  if (code === 1) return 'trời ít mây';
  if (code === 2) return 'trời có mây';
  if (code === 3) return 'trời nhiều mây';
  if (code === 45 || code === 48) return 'có sương mù';
  if (code >= 51 && code <= 57) return 'có mưa phùn';
  if (code === 61 || code === 66) return 'có mưa nhỏ';
  if (code === 63) return 'có mưa vừa';
  if (code === 65 || code === 67) return 'có mưa to';
  if (code >= 71 && code <= 77) return 'có tuyết';
  if (code === 80) return 'có mưa rào nhẹ';
  if (code === 81) return 'có mưa rào';
  if (code === 82) return 'có mưa rào rất to';
  if (code === 85 || code === 86) return 'có mưa tuyết';
  if (code === 95) return 'có giông';
  if (code === 96 || code === 99) return 'có giông kèm mưa đá';
  return 'thời tiết bình thường';
}
export function isRainCode(code: number) {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
}

/** Waits for a shared promise but stops waiting (only this caller) when `signal` aborts. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

const DAY_OFFSETS: [string, number][] = [
  ['hôm nay|bữa nay|bây giờ|hiện tại|năm nay|tháng này', 0], ['ngày mai|mai', 1], ['ngày kia|ngày mốt', 2],
  ['hôm qua', -1], ['hôm kia', -2],
];
// Every piece a pure "what time/date is it" sentence may consist of.
const DATE_UNITS: [string, 'time' | 'weekday' | 'date' | 'month' | 'year' | 'skip'][] = [
  ['(?:là )?mấy giờ(?: rồi)?|(?:là )?bao nhiêu giờ(?: rồi)?|giờ là mấy giờ', 'time'],
  ['(?:là )?thứ mấy(?: rồi)?', 'weekday'],
  ['(?:là )?ngày (?:mấy|bao nhiêu)(?: rồi)?', 'date'],
  ['(?:là )?tháng (?:mấy|bao nhiêu)(?: rồi)?', 'month'],
  ['(?:là )?năm (?:mấy|bao nhiêu)(?: rồi)?', 'year'],
  ['và|là|giờ|rồi', 'skip'],
];

export class WorldInfo {
  private forecast?: Forecast;
  private forecastKey = '';
  private pending?: Promise<Forecast>;
  private location?: Promise<Place>;
  private locationKey = '';
  private zone?: { configured: string; valid: string };

  constructor(private now: () => Date = () => new Date()) {}

  /** ASSISTANT_TIMEZONE if it is a real IANA zone, else Vietnam (a typo must not break every turn). */
  timeZone(): string {
    const configured = process.env.ASSISTANT_TIMEZONE?.trim() || DEFAULT_ZONE;
    if (this.zone?.configured === configured) return this.zone.valid;
    let valid = configured;
    try { new Intl.DateTimeFormat('en-US', { timeZone: configured }); } catch {
      console.warn(`ASSISTANT_TIMEZONE "${configured}" is not a valid IANA time zone; using ${DEFAULT_ZONE}`);
      valid = DEFAULT_ZONE;
    }
    this.zone = { configured, valid };
    return valid;
  }

  /** Calendar fields of `date` in the assistant's time zone (not the PC's). */
  parts(date: Date = this.now()) {
    const values: Record<string, string> = {};
    for (const p of new Intl.DateTimeFormat('en-US', {
      timeZone: this.timeZone(), year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(date)) values[p.type] = p.value;
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(values.weekday);
    return { year: +values.year, month: +values.month, day: +values.day,
      hour: +values.hour % 24, minute: +values.minute, weekday };
  }
  /** "2026-11-19" of today + offset days, in the assistant's zone. */
  private dayKey(offset: number) {
    const p = this.parts(this.now());
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day + offset, 12));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  /** The instant of local wall-clock time y-mo-d h:mi in the assistant's zone. */
  localInstant(year: number, month: number, day: number, hour: number, minute: number): Date {
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    let guess = wanted;
    for (let i = 0; i < 2; i++) { // converge on the zone offset (DST-safe for other zones)
      const p = this.parts(new Date(guess));
      guess += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    }
    return new Date(guess);
  }
  currentTime(): Date { return this.now(); }

  /** "3 giờ 25 phút chiều", "đúng 12 giờ trưa". */
  spokenTime(hour: number, minute: number): string {
    const period = hour < 4 ? 'đêm' : hour < 11 ? 'sáng' : hour < 13 ? 'trưa' : hour < 18 ? 'chiều' : hour < 22 ? 'tối' : 'đêm';
    const h12 = hour % 12 || 12;
    return minute === 0 ? `đúng ${h12} giờ ${period}` : `${h12} giờ ${minute} phút ${period}`;
  }

  /** Compact clock for the LLM turn message: "15:31, thứ Năm 19/11/2026". */
  clockContext(): string {
    const p = this.parts(this.now());
    return `${p.hour}:${String(p.minute).padStart(2, '0')}, ${WEEKDAYS[p.weekday]} ${p.day}/${p.month}/${p.year}`;
  }

  /**
   * Answers only sentences made entirely of "what time/day/date is it" pieces,
   * optionally after one day word: "mấy giờ rồi", "hôm nay là thứ mấy ngày mấy",
   * "ngày mai là ngày bao nhiêu", "năm nay là năm mấy". "Bác Hồ sinh năm bao
   * nhiêu", "bật đèn lúc mấy giờ" or "giờ ở Mỹ là mấy giờ" are not such sentences.
   */
  timeReply(input: string): WorldAnswer | undefined {
    const m = matcher(input);
    const english = m.text.replace(/\s+/g, ' ');
    let asks = new Set<string>();
    let offset = 0;
    if (/^(?:what time is it(?: now)?|what s the time|what is the time)$/.test(english)) asks.add('time');
    else if (/^(?:what day is (?:it|today)|what day is it today)$/.test(english)) asks.add('weekday');
    else if (/^(?:what s the date(?: today)?|what is the date(?: today)?|what is today s date|today s date)$/.test(english)) asks.add('date');
    else {
      let rest = m.core;
      for (const [pattern, value] of DAY_OFFSETS) {
        const after = m.eat(rest, pattern);
        if (after !== undefined) { rest = after; offset = value; break; }
      }
      // Pure question pieces only; anything else ("sinh", "ở mỹ", "lúc", "bật đèn") -> not ours.
      while (rest) {
        let matched = false;
        // "bây giờ mấy giờ, hôm nay thứ mấy": a second "today" anchor is fine, another day is not.
        const anchor = m.eat(rest, 'hôm nay|bữa nay|bây giờ|hiện tại');
        if (anchor !== undefined && offset === 0) { rest = anchor; continue; }
        for (const [pattern, kind] of DATE_UNITS) {
          const after = m.eat(rest, pattern);
          if (after !== undefined) { if (kind !== 'skip') asks.add(kind); rest = after; matched = true; break; }
        }
        if (!matched) return undefined;
      }
    }
    if (!asks.size) return undefined;
    // "ngày mai mấy giờ" is not a clock question; "hôm qua là thứ mấy" is fine.
    if (asks.has('time') && offset !== 0) return undefined;

    const p = this.parts(this.now());
    const pieces: string[] = [];
    if (asks.has('time')) pieces.push(`bây giờ là ${this.spokenTime(p.hour, p.minute)}`);
    const target = new Date(Date.UTC(p.year, p.month - 1, p.day + offset, 12));
    const onlyYear = asks.has('year') && !asks.has('weekday') && !asks.has('date') && !asks.has('month');
    const onlyMonth = asks.has('month') && !asks.has('weekday') && !asks.has('date');
    if (onlyYear) pieces.push(`năm nay là năm ${target.getUTCFullYear()}`);
    else if (onlyMonth) pieces.push(`bây giờ là tháng ${target.getUTCMonth() + 1} năm ${target.getUTCFullYear()}`);
    else if (asks.has('weekday') || asks.has('date') || asks.has('month')) {
      const label = ({ 1: 'ngày mai', 2: 'ngày kia', [-1]: 'hôm qua', [-2]: 'hôm kia' } as Record<number, string>)[offset] ?? 'hôm nay';
      pieces.push(`${label} là ${WEEKDAYS[target.getUTCDay()]}, ngày ${target.getUTCDate()} tháng ${target.getUTCMonth() + 1} năm ${target.getUTCFullYear()}`);
    }
    return { intent: 'time', reply: `Dạ, ${pieces.join(', ')} đại ca ạ.` };
  }

  /**
   * A weather question needs a clear cue: "thời tiết/dự báo/ngoài trời", or rain
   * words plus a question/time word, or "trời" + temperature words + a question
   * word. Commands, songs (also by catalog title), stories/poems and room
   * questions are never weather.
   */
  isWeatherQuestion(input: string, trackTitles: string[] = []): boolean {
    const m = matcher(input);
    if (m.has('bật|tắt|mở|phát|chơi|dừng|hát|làm thơ|bài thơ|thơ|kể|câu chuyện|chuyện|sáng tác|nhạc|bài hát|ca khúc|bài|đèn|' +
      'turn on|turn off|play|song|music|poem|story')) return false;
    if (m.has('phòng|trong nhà|room')) return false; // the DHT22 answers room questions
    const folded = foldVietnamese(m.text);
    if (trackTitles.some(title => { const t = foldVietnamese(title).trim(); return t.length >= 3 && folded.includes(t); })) return false;
    if (m.has('thời tiết|dự báo|ngoài trời|weather|forecast|will it rain|is it raining|going to rain|umbrella')) return true;
    const question = 'không|chưa|sao|thế nào|ra sao|bao nhiêu|mấy|có mưa|đang';
    const when = 'hôm nay|ngày mai|mai|ngày kia|ngày mốt|sáng nay|trưa nay|chiều nay|tối nay|đêm nay|sáng mai|trưa mai|chiều mai|tối mai|đêm mai|lát nữa|bây giờ';
    if (m.accented) {
      if (m.has('mưa|bão|giông|áo mưa|mang ô|mang dù') && (m.has(question) || m.has(when))) return true;
      return m.has('trời') && m.has('nóng|lạnh|rét|mát|nắng|gió|mấy độ|bao nhiêu độ|nhiệt độ') &&
        m.has('không|chưa|sao|thế nào|ra sao|bao nhiêu|mấy');
    }
    // Without diacritics many words collide (mua = buy, bao = how much, gio = hour, mat = lose):
    // require "troi" plus a question word.
    return m.has('trời') && m.has('mưa|nắng|nóng|lạnh|rét|mấy độ|bao nhiêu độ|nhiệt độ') &&
      m.has('không|chưa|thế nào|ra sao|bao nhiêu|mấy');
  }

  async weatherReply(input: string, signal: AbortSignal, trackTitles: string[] = []): Promise<WorldAnswer | undefined> {
    if (!this.isWeatherQuestion(input, trackTitles)) return undefined;
    const m = matcher(input);
    if (m.has('hôm qua|hôm kia|tuần này|tuần sau|tuần tới|tuần trước|cuối tuần|tháng này|tháng sau|năm nay|năm sau|năm ngoái|yesterday|next week|weekend')) {
      return { intent: 'weather', reply: 'Dạ em chỉ xem được dự báo cho hôm nay, ngày mai và ngày kia thôi đại ca ạ.' };
    }
    const day = m.has('ngày kia|ngày mốt') ? 2 :
      m.has('ngày mai|sáng mai|trưa mai|chiều mai|tối mai|đêm mai|tomorrow') || /^mai\s/.test(m.core + ' ') && !m.has('hôm nay') ? 1 : 0;
    const part = /(sáng|trưa|chiều|tối|đêm) (?:nay|mai)/u.exec(m.accented ? m.text : '')?.[1] ??
      /(sang|trua|chieu|toi|dem) (?:nay|mai)/.exec(m.accented ? '' : m.text)?.[1];
    const windows: Record<string, [number, number]> = {
      sáng: [6, 11], sang: [6, 11], trưa: [11, 13], trua: [11, 13], chiều: [13, 18], chieu: [13, 18],
      tối: [18, 22], toi: [18, 22], đêm: [22, 24], dem: [22, 24],
    };
    const window = part ? windows[part] : undefined;
    const label = part ? `${m.accented ? part : ({ sang: 'sáng', trua: 'trưa', chieu: 'chiều', toi: 'tối', dem: 'đêm' } as Record<string, string>)[part]} ${day ? 'mai' : 'nay'}` :
      day === 1 ? 'ngày mai' : day === 2 ? 'ngày kia' : 'hôm nay';
    const focus = m.has('mưa|áo mưa|mang ô|mang dù|rain|raining|umbrella') ? 'rain' :
      m.has('nóng|lạnh|rét|mát|độ|nhiệt') ? 'temperature' : window ? 'rain' : 'general';
    let forecast: Forecast, place: string;
    try {
      ({ place } = await untilAborted(this.resolveLocation(), signal));
      forecast = await untilAborted(this.loadForecast(day), signal);
    } catch (error) {
      signal.throwIfAborted();
      console.warn(`Weather unavailable: ${(error as Error).message}`);
      return { intent: 'weather', reply: 'Dạ em chưa lấy được thông tin thời tiết lúc này, đại ca kiểm tra mạng giúp em nhé.' };
    }
    return { intent: 'weather', reply: this.composeWeather(forecast, place, day, focus, label, window) };
  }

  /** One sentence for the morning briefing; undefined when the forecast is unavailable. */
  async briefWeather(signal: AbortSignal): Promise<string | undefined> {
    try {
      const { place } = await untilAborted(this.resolveLocation(), signal);
      const f = await untilAborted(this.loadForecast(0), signal);
      const i = f.daily.time.indexOf(this.dayKey(0));
      const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
      const nowHour = this.parts().hour;
      let rain = -1;
      f.hourly.time.forEach((time, index) => {
        const value = f.hourly.rain[index];
        if (time.startsWith(this.dayKey(0)) && Number(time.slice(11, 13)) >= nowHour && ok(value)) rain = Math.max(rain, value);
      });
      if (rain < 0 && ok(f.daily.rain[i])) rain = f.daily.rain[i] as number;
      const range = ok(f.daily.min[i]) && ok(f.daily.max[i]) ? `, từ ${Math.round(f.daily.min[i])} đến ${Math.round(f.daily.max[i])} độ` : '';
      const chance = rain >= 0 ? `, khả năng mưa ${Math.round(rain)} phần trăm` : '';
      const advice = rain >= 60 ? ', nhớ mang áo mưa nhé' : '';
      return `${place} bây giờ ${describeWeather(f.current.code)}${range}${chance}${advice}.`;
    } catch (error) {
      signal.throwIfAborted();
      console.warn(`Briefing weather unavailable: ${(error as Error).message}`);
      return undefined;
    }
  }

  private composeWeather(f: Forecast, place: string, day: number, focus: 'rain' | 'temperature' | 'general',
    label: string, window?: [number, number]): string {
    const ok = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
    const key = this.dayKey(day);
    const i = f.daily.time.indexOf(key);
    const nowHour = this.parts(this.now()).hour;
    const range = ok(f.daily.min[i]) && ok(f.daily.max[i]) ? `từ ${Math.round(f.daily.min[i])} đến ${Math.round(f.daily.max[i])} độ` : '';
    const advice = (p: number) => (p >= 60 ? ', đại ca nhớ mang áo mưa nhé' : p >= 30 ? ', có thể có mưa rải rác' : '');

    // Rain chance for the hours that are still ahead in the asked day/part of day.
    const rainOutlook = () => {
      let peak = -1, peakHour = -1;
      f.hourly.time.forEach((time, index) => {
        if (!time.startsWith(key)) return;
        const hour = Number(time.slice(11, 13)), value = f.hourly.rain[index];
        if (!ok(value) || (day === 0 && hour < nowHour) || (window && (hour < window[0] || hour >= window[1]))) return;
        if (value > peak) { peak = value; peakHour = hour; }
      });
      // A whole future day uses the official daily maximum; today/parts of a day use the hours ahead.
      if (day > 0 && !window && ok(f.daily.rain[i])) return { p: Math.round(f.daily.rain[i] as number), hour: peakHour };
      if (peak >= 0) return { p: Math.round(peak), hour: peakHour };
      if (window) return undefined; // that part of the day is already over
      return ok(f.daily.rain[i]) ? { p: Math.round(f.daily.rain[i] as number), hour: -1 } : undefined;
    };

    if (focus === 'rain') {
      if (day === 0 && !window && isRainCode(f.current.code)) {
        return `Dạ, ở ${place} bây giờ đang ${describeWeather(f.current.code)} đó đại ca, nhớ mang áo mưa nhé.`;
      }
      const outlook = rainOutlook();
      if (!outlook) return window && day === 0 ? `Dạ, ${label} đã qua rồi đại ca ạ.` : `Dạ, em chưa có dự báo mưa ${label} ở ${place}.`;
      const when = outlook.p >= 30 && outlook.hour >= 0 ? `, dễ mưa nhất khoảng ${this.spokenTime(outlook.hour, 0).replace('đúng ', '')}` : '';
      const sky = day > 0 && !window && f.daily.code[i] >= 0 ? ` ${describeWeather(f.daily.code[i])},` : '';
      return `Dạ, ${label} ở ${place}${sky} khả năng mưa ${outlook.p} phần trăm${when}${advice(outlook.p) || ', chắc không mưa đâu ạ'}.`;
    }
    const outlook = rainOutlook();
    const chance = outlook ? `, khả năng mưa ${outlook.p} phần trăm${advice(outlook.p)}` : '';
    if (day > 0) {
      const sky = f.daily.code[i] >= 0 ? describeWeather(f.daily.code[i]) : 'chưa rõ trời thế nào';
      return `Dạ, ${label} ở ${place} ${sky}${range ? `, nhiệt độ ${range}` : ''}${chance}.`;
    }
    const c = f.current;
    const feels = ok(c.apparent) ? `, cảm giác như ${Math.round(c.apparent)} độ` : '';
    if (focus === 'temperature') {
      const humid = ok(c.humidity) ? `, độ ẩm ${Math.round(c.humidity)} phần trăm` : '';
      const high = ok(f.daily.max[i]) ? ` Hôm nay cao nhất ${Math.round(f.daily.max[i])} độ.` : '';
      return `Dạ, ngoài trời ở ${place} đang ${Math.round(c.temperature)} độ${feels}${humid}.${high}`;
    }
    const today = range ? ` Hôm nay ${range}${chance}.` : chance ? ` Hôm nay${chance.slice(1)}.` : '';
    return `Dạ, ở ${place} bây giờ ${describeWeather(c.code)}, ${Math.round(c.temperature)} độ${feels}.${today}`;
  }

  /** WEATHER_LAT/WEATHER_LON, else WEATHER_CITY via Open-Meteo geocoding, else Ho Chi Minh City. */
  private resolveLocation(): Promise<Place> {
    const lat = Number(process.env.WEATHER_LAT), lon = Number(process.env.WEATHER_LON);
    const configuredPlace = process.env.WEATHER_PLACE?.trim();
    if (process.env.WEATHER_LAT && process.env.WEATHER_LON && Number.isFinite(lat) && Number.isFinite(lon)) {
      return Promise.resolve({ latitude: lat, longitude: lon, place: configuredPlace || 'chỗ đại ca' });
    }
    const city = process.env.WEATHER_CITY?.trim();
    if (!city) return Promise.resolve({ latitude: 10.8231, longitude: 106.6297, place: configuredPlace || 'Thành phố Hồ Chí Minh' });
    const key = `${city}|${configuredPlace ?? ''}`;
    if (!this.location || this.locationKey !== key) {
      this.locationKey = key;
      const url = `https://geocoding-api.open-meteo.com/v1/search?count=1&language=vi&format=json&name=${encodeURIComponent(city)}`;
      // Shared by concurrent turns, so it has its own timeout instead of one caller's signal.
      const lookup: Promise<Place> = fetch(url, { signal: AbortSignal.timeout(Number(process.env.WEATHER_TIMEOUT_MS) || 4000) })
        .then(async response => {
          if (!response.ok) throw new Error(`geocoding HTTP ${response.status}`);
          const body: any = await response.json();
          const hit = body?.results?.[0];
          if (!hit || !Number.isFinite(hit.latitude) || !Number.isFinite(hit.longitude)) throw new Error(`city not found: ${city}`);
          return { latitude: hit.latitude, longitude: hit.longitude, place: configuredPlace || String(hit.name || city).slice(0, 60) };
        });
      this.location = lookup;
      lookup.catch(() => { if (this.location === lookup) this.location = undefined; }); // retry next time
    }
    return this.location;
  }

  /** Cached forecast that covers today + `day`; data from before midnight is refetched. */
  private async loadForecast(day: number): Promise<Forecast> {
    const ttl = Number(process.env.WEATHER_CACHE_MS) || 10 * 60_000;
    const covers = (f?: Forecast) => !!f && f.daily.time.includes(this.dayKey(day)) && f.daily.time.includes(this.dayKey(0));
    const location = await this.resolveLocation();
    const key = `${location.latitude},${location.longitude},${this.timeZone()}`;
    const cached = this.forecastKey === key ? this.forecast : undefined;
    if (cached && Date.now() - cached.fetchedAt < ttl && covers(cached)) return cached;
    if (!this.pending) {
      this.pending = this.fetchForecast(location).then(value => { this.forecast = value; this.forecastKey = key; return value; })
        .finally(() => { this.pending = undefined; });
    }
    try {
      const fresh = await this.pending;
      if (!covers(fresh)) throw new Error('forecast does not cover the requested day');
      return fresh;
    } catch (error) {
      // A recent forecast (up to 3 h) beats no answer when the network blips.
      if (cached && Date.now() - cached.fetchedAt < 3 * 3600_000 && covers(cached)) return cached;
      throw error;
    }
  }

  private async fetchForecast(location: Place): Promise<Forecast> {
    const query = new URLSearchParams({
      latitude: String(location.latitude), longitude: String(location.longitude), timezone: this.timeZone(), forecast_days: '3',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code',
      hourly: 'precipitation_probability',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    });
    // Shared by concurrent turns: its own timeout, never one caller's AbortSignal.
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${query}`,
      { signal: AbortSignal.timeout(Number(process.env.WEATHER_TIMEOUT_MS) || 4000) });
    if (!response.ok) throw new Error(`forecast HTTP ${response.status}`);
    const body: any = await response.json();
    const current = body?.current, hourly = body?.hourly, daily = body?.daily;
    const numbers = (value: unknown) => Array.isArray(value) ? value.map(v => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : [];
    if (!current || !daily || !Array.isArray(daily.time) || !daily.time.length ||
        ![current.temperature_2m, current.weather_code].every(Number.isFinite)) {
      throw new Error('forecast response is incomplete');
    }
    return {
      fetchedAt: Date.now(),
      current: { temperature: current.temperature_2m, code: current.weather_code,
        apparent: Number.isFinite(current.apparent_temperature) ? current.apparent_temperature : NaN,
        humidity: Number.isFinite(current.relative_humidity_2m) ? current.relative_humidity_2m : NaN },
      hourly: { time: Array.isArray(hourly?.time) ? hourly.time.map(String) : [], rain: numbers(hourly?.precipitation_probability) },
      daily: { time: daily.time.map(String), code: numbers(daily.weather_code).map(v => v ?? -1),
        max: numbers(daily.temperature_2m_max).map(v => v ?? NaN), min: numbers(daily.temperature_2m_min).map(v => v ?? NaN),
        rain: numbers(daily.precipitation_probability_max) },
    };
  }
}
