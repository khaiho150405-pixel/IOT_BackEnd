/**
 * Deterministic voice skills that run before the LLM: wake word, LED styling,
 * timers/alarms/Pomodoro and the morning briefing trigger.
 *
 * Like WorldInfo, every parser is STRICT: it returns undefined unless the
 * sentence is clearly that command, so ordinary chat still reaches Qwen.
 */
import { foldVietnamese, matcher, WorldInfo } from './world';

// ---------------------------------------------------------------------------
// Numbers ("hai mươi lăm", "25", "một trăm linh năm")
// ---------------------------------------------------------------------------
const DIGITS: Record<string, number> = { khong: 0, mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5,
  sau: 6, bay: 7, tam: 8, chin: 9 };
const NUMBER_WORD = '\\d{1,4}|không|một|mốt|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín|mười|mươi|trăm|linh|lẻ';

export function vietnameseNumber(words: string): number | undefined {
  const tokens = foldVietnamese(words).split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens.length > 6) return undefined;
  if (tokens.length === 1 && /^\d{1,4}$/.test(tokens[0])) return Number(tokens[0]);
  let total = 0, current = 0, seen = false;
  for (const t of tokens) {
    if (t in DIGITS) { current += DIGITS[t]; seen = true; continue; }
    if (t === 'muoi') { current = (current === 0 ? 1 : current) * 10; seen = true; continue; }
    if (t === 'tram') { total += (current === 0 ? 1 : current) * 100; current = 0; seen = true; continue; }
    if (t === 'linh' || t === 'le') continue;
    return undefined;
  }
  return seen ? total + current : undefined;
}

// ---------------------------------------------------------------------------
// Wake word
// ---------------------------------------------------------------------------
const DEFAULT_WAKE = 'này em|nè em|ê em|em ơi|hey em|alo em|ok em|trợ lý ơi';

/**
 * Finds a wake phrase among the first words of a transcript and returns what
 * follows it ("này em, bật đèn lên" -> "bật đèn lên"). PhoWhisper writes the
 * phrase with or without a comma; "nay em" (no diacritics) is accepted too.
 */
export function stripWakeWord(transcript: string): { woken: boolean; rest: string } {
  const configured = process.env.WAKE_WORDS?.split(/[|,;]/).map(w => w.trim()).filter(Boolean).join('|') || DEFAULT_WAKE;
  const text = transcript.normalize('NFC').trim();
  const lower = text.toLocaleLowerCase('vi');
  const accented = foldVietnamese(lower) !== lower.replace(/đ/g, 'd');
  // Accented transcripts are compared with accents ("nay em đi học" is not "này em").
  const form = (value: string) => (accented ? value.toLocaleLowerCase('vi').normalize('NFC') : foldVietnamese(value));
  // "ê/éc/đây cu/ku": "/" lists how the recogniser may write each word of the phrase.
  const phrases = configured.split('|').map(p => form(p).replace(/[^\p{L}\p{N} /]/gu, ' ').replace(/\s*\/\s*/g, '/').trim()).filter(Boolean);
  // Same length as `text` (lowercasing/NFC keep Vietnamese letters 1:1), so indexes cut the original.
  const words = [...(accented ? lower : foldVietnamese(text)).matchAll(/[\p{L}\p{N}]+/gu)];
  for (let start = 0; start < Math.min(3, words.length); start++) {
    for (const phrase of phrases) {
      const parts = phrase.split(/\s+/);
      if (parts.every((part, k) => words[start + k] !== undefined && part.split('/').includes(words[start + k][0]))) {
        // "này em"/"nè em" count only at the start or after an interjection, not in
        // "cái này em làm chưa", "anh nói này em nghe".
        const demonstrative = /^(?:này|nè|nay|ne) /.test(phrase);
        const before = start ? words[start - 1][0] : '';
        if (demonstrative && start > 0 && !/^(?:dạ|ờ|à|ừ|ơ|alo|ê|da|o|a|u|e)$/.test(before)) continue;
        const last = words[start + parts.length - 1];
        const rest = text.slice(last.index! + last[0].length).replace(/^[\s,.!?;:…-]+/u, '')
          .replace(/^(?:ơi|oi)(?![\p{L}\p{N}])[\s,.!?;:…-]*/iu, '').trim();
        return { woken: true, rest };
      }
    }
  }
  return { woken: false, rest: text };
}

// ---------------------------------------------------------------------------
// LED styling
// ---------------------------------------------------------------------------
export type LedStyle = {
  color?: [number, number, number]; colorName?: string;
  effect?: 'solid' | 'blink' | 'rainbow' | 'breathe';
  brightness?: number | 'up' | 'down';
  mode?: 'temperature' | 'manual';
};
const COLORS: [string, string, [number, number, number]][] = [
  // Longest names first so "xanh dương" wins over "xanh".
  ['xanh dương|xanh nước biển|xanh da trời|xanh biển|blue', 'xanh dương', [0, 60, 255]],
  ['xanh lá cây|xanh lá|xanh lục|green', 'xanh lá', [0, 255, 0]],
  ['xanh ngọc|lục lam|cyan', 'xanh ngọc', [0, 255, 200]],
  ['đỏ|red', 'đỏ', [255, 0, 0]],
  ['vàng|yellow', 'vàng', [255, 170, 0]],
  ['cam|orange', 'cam', [255, 70, 0]],
  ['tím|purple|violet', 'tím', [160, 0, 255]],
  ['hồng|pink', 'hồng', [255, 40, 120]],
  ['trắng|white', 'trắng', [255, 255, 255]],
  ['xanh', 'xanh lá', [0, 255, 0]],
];

/**
 * "đổi đèn sang màu tím", "đèn màu đỏ", "cho đèn nhấp nháy", "bật chế độ cầu vồng",
 * "tăng độ sáng", "độ sáng 50 phần trăm", "đèn báo nhiệt độ". Questions ("đèn màu
 * gì?") and negations ("đừng đổi màu") are not commands.
 */
export function parseLedStyle(input: string, trackTitles: string[] = []): LedStyle | undefined {
  const m = matcher(input);
  if (m.has('đừng|không được|chưa cần') || m.has('màu gì|màu nào|mấy màu|ra sao|thế nào|phải không|không vậy|là gì|là sao') ||
      m.has('nhạc|bài hát|ca khúc|bài|phát|giao thông|áo|bầu trời|thích|đẹp|lỗi|hỏng|bị')) return undefined;
  // Questions are not commands: "em có thích màu đỏ không", "sao đèn lại nhấp nháy".
  if (new RegExp(`(?:^|\\s)(?:${m.accented ? 'không|chưa|à|hả|nhỉ|sao' : 'khong|chua|ha|nhi|sao'})$`, 'u').test(m.core) ||
      new RegExp(`^(?:${m.accented ? 'sao|tại sao|vì sao' : 'sao|tai sao|vi sao'})(?![\\p{L}])`, 'u').test(m.core)) return undefined;
  const folded = foldVietnamese(m.text);
  if (trackTitles.some(title => { const t = foldVietnamese(title).trim(); return t.length >= 3 && folded.includes(t); })) return undefined;
  const aboutLight = m.has('đèn|led|màu|độ sáng|cầu vồng|nhấp nháy|chớp');
  if (!aboutLight) return undefined;
  // An imperative cue: a change verb, or the sentence starts with the light itself.
  const imperative = m.has('đổi|chuyển|cho|bật|để|làm|chỉnh|tăng|giảm|đặt|set|tắt|bỏ|ngừng|thôi') ||
    new RegExp(`^(?:${m.accented ? 'đèn|màu|led|chế độ|độ sáng' : 'den|mau|led|che do|do sang'})(?![\\p{L}])`, 'u').test(m.core);
  if (!imperative) return undefined;
  // "tắt nhấp nháy" / "bỏ chế độ cầu vồng" switch the effect off, never on.
  if (m.has('(?:tắt|bỏ|ngừng|thôi|dừng) (?:chế độ |hiệu ứng |kiểu |đèn )?(?:nhấp nháy|nháy|chớp|cầu vồng|nhịp thở|thở|bảy màu)|' +
      'không (?:nhấp nháy|nháy|chớp)(?: nữa)?|hết nháy')) return { effect: 'solid', mode: 'manual' };
  // "tắt đèn (đỏ)" is a plain LED off command for the normal path.
  if (m.has('tắt đèn|tắt led|tắt hết đèn')) return undefined;
  const style: LedStyle = {};
  if (m.has('báo nhiệt độ|theo nhiệt độ|màu nhiệt độ|nhiệt độ phòng')) style.mode = 'temperature';
  for (const [pattern, name, rgb] of COLORS) {
    if (style.mode === 'temperature') break;
    const forms = m.accented ? `màu ${pattern}|đèn ${pattern}|sang ${pattern}|thành ${pattern}|${pattern}` : `màu ${pattern}`;
    if (m.has(forms) && m.has('màu|đèn|đổi|chuyển|sang|thành|led')) {
      style.color = rgb; style.colorName = name; break;
    }
  }
  if (m.has('nhấp nháy|nháy|chớp|blink')) style.effect = 'blink';
  else if (m.has('cầu vồng|bảy màu|nhiều màu|đổi màu liên tục|đổi màu liên tục|rainbow|disco')) style.effect = 'rainbow';
  else if (m.has('nhịp thở|kiểu thở|thở|sáng dần|mờ dần|breathe')) style.effect = 'breathe';
  else if (m.has('đứng yên|không nháy|tắt hiệu ứng|bình thường|sáng đứng|bỏ hiệu ứng')) style.effect = 'solid';
  const percent = new RegExp(`độ sáng (?:là |lên |xuống )?((?:${NUMBER_WORD})(?: (?:${NUMBER_WORD}))*) ?(?:phần trăm|%)`, 'u')
    .exec(m.accented ? m.text : '') ?? /do sang (?:la |len |xuong )?((?:\d{1,3}|[a-z]+)(?: [a-z]+)*) ?(?:phan tram|%)/.exec(m.accented ? '' : m.text);
  const value = percent ? vietnameseNumber(percent[1]) : undefined;
  if (value !== undefined && value >= 1 && value <= 100) style.brightness = Math.max(5, Math.round(value * 2.55));
  else if (m.has('sáng nhất|sáng tối đa|độ sáng tối đa|sáng hết cỡ')) style.brightness = 255;
  else if (m.has('tối nhất|tối thiểu|mờ nhất')) style.brightness = 8;
  else if (m.has('sáng hơn|tăng độ sáng|sáng lên|tăng sáng')) style.brightness = 'up';
  else if (m.has('tối hơn|giảm độ sáng|dịu hơn|mờ hơn|giảm sáng|tối lại')) style.brightness = 'down';
  if (!style.color && !style.effect && style.brightness === undefined && !style.mode) return undefined;
  // A bare color word needs a change verb or the word "màu"/"đèn" right before it.
  if (style.color && !style.effect && style.brightness === undefined && !m.has('màu|đổi|chuyển|sang|thành|đèn')) return undefined;
  if (!style.mode && (style.color || style.effect)) style.mode = 'manual';
  return style;
}

export function ledStyleReply(style: LedStyle): string {
  if (style.mode === 'temperature') return 'Dạ, đèn giờ sẽ báo nhiệt độ phòng: mát là xanh dương, nóng là đỏ, đại ca.';
  const parts: string[] = [];
  if (style.color) parts.push(`màu ${style.colorName}`);
  if (style.effect === 'blink') parts.push('nhấp nháy');
  if (style.effect === 'rainbow') parts.push('chế độ cầu vồng');
  if (style.effect === 'breathe') parts.push('kiểu nhịp thở');
  if (style.effect === 'solid') parts.push('sáng đứng yên');
  if (style.brightness === 'up') parts.push('sáng hơn');
  else if (style.brightness === 'down') parts.push('dịu hơn');
  else if (typeof style.brightness === 'number') parts.push(`độ sáng ${Math.round(style.brightness / 2.55)} phần trăm`);
  return `Dạ, em đã chuyển đèn sang ${parts.join(', ')} rồi đại ca.`;
}

/** Room temperature -> LED color: 22 °C and below blue, 28 °C green, 34 °C and above red. */
export function temperatureColor(celsius: number): [number, number, number] {
  const t = Math.max(22, Math.min(34, celsius));
  const hue = t <= 28 ? 160 - (t - 22) * (64 / 6) : 96 - (t - 28) * 16; // HSV-ish 160 blue -> 96 green -> 0 red
  const h = Math.max(0, hue) / 255 * 6;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : [x, 0, 1];
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

// ---------------------------------------------------------------------------
// Timers, alarms, Pomodoro
// ---------------------------------------------------------------------------
export type ScheduleCommand =
  | { op: 'timer'; ms: number; label: string }
  | { op: 'alarm'; at: Date; label: string }
  | { op: 'pomodoro'; focusMin: number; breakMin: number; cycles: number }
  | { op: 'cancel'; kind: 'timer' | 'alarm' | 'pomodoro' | 'all' }
  | { op: 'status' };

const PRONOUN = '(?:anh|em|tôi|mình|chị|tớ|bọn mình|cả nhà)';

/** "1 tiếng 30 phút", "mười lăm phút", "nửa tiếng", "hai tiếng rưỡi", "30 giây" -> ms. */
function parseDuration(text: string, accented: boolean): { ms: number; match: string } | undefined {
  const src = (pattern: string) => (accented ? pattern : foldVietnamese(pattern));
  const num = `(?:${NUMBER_WORD})(?: (?:${NUMBER_WORD}))*`;
  const unit = new RegExp(`(?<![\\p{L}\\p{N}])(${src(num)}) (${src('tiếng|giờ|phút|giây')})(?: (${src('rưỡi')}))?(?![\\p{L}\\p{N}])`, 'gu');
  let ms = 0, first = -1, last = -1;
  for (const hit of text.matchAll(unit)) {
    let words = hit[1].split(' ');
    if (!accented && words.length > 1 && /^(?:sau|trong)$/.test(words[0]) && vietnameseNumber(words.slice(1).join(' ')) !== undefined) {
      words = words.slice(1);
    }
    let value = vietnameseNumber(words.join(' '));
    while (value === undefined && words.length > 1) { words = words.slice(1); value = vietnameseNumber(words.join(' ')); }
    if (value === undefined) continue;
    const u = foldVietnamese(hit[2]);
    const factor = u === 'giay' ? 1000 : u === 'phut' ? 60_000 : 3_600_000;
    ms += value * factor + (hit[3] ? factor / 2 : 0);
    if (first < 0) first = hit.index!;
    last = hit.index! + hit[0].length;
  }
  const half = new RegExp(`(?<![\\p{L}])${src('nửa tiếng|nửa giờ')}(?![\\p{L}])`, 'u').exec(text);
  if (half) { ms += 30 * 60_000; first = first < 0 ? half.index : Math.min(first, half.index); last = Math.max(last, half.index + half[0].length); }
  return ms > 0 ? { ms, match: text.slice(first, last) } : undefined;
}

/** Clock time "6 giờ 30 sáng mai", "5 giờ rưỡi chiều", "7 giờ kém 15", "6:30" -> next instant. */
function parseClock(text: string, accented: boolean, world: WorldInfo): { at: Date; match: string } | undefined {
  const src = (pattern: string) => (accented ? pattern : foldVietnamese(pattern));
  const num = `(?:${NUMBER_WORD})(?: (?:${NUMBER_WORD}))*`;
  const clock = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:(\\d{1,2})[:h](\\d{2})|(${src(num)}) ${src('giờ')}(?: (${src('rưỡi')})| ${src('kém')} (${src(num)})(?: ${src('phút')})?| (${src(num)})(?: ${src('phút')})?)?)` +
    `(?: (${src('sáng|trưa|chiều|tối|đêm')}))?(?: (${src('nay|mai|hôm nay|ngày mai|ngày kia|ngày mốt')}))?(?![\\p{L}\\p{N}])`, 'u');
  const hit = clock.exec(text);
  if (!hit) return undefined;
  let hour = hit[1] !== undefined ? Number(hit[1]) : vietnameseNumber(hit[3] ?? '');
  let minute = hit[2] !== undefined ? Number(hit[2]) : hit[4] ? 30 : hit[5] ? -(vietnameseNumber(hit[5]) ?? NaN) :
    hit[6] ? vietnameseNumber(hit[6]) ?? NaN : 0;
  if (hour === undefined || !Number.isFinite(minute) || hour > 24 || Math.abs(minute) >= 60) return undefined;
  if (minute < 0) { hour -= 1; minute += 60; }
  const period = hit[7] ? foldVietnamese(hit[7]) : '';
  if ((period === 'chieu' || period === 'toi') && hour < 12) hour += 12;
  else if (period === 'trua' && hour <= 2) hour += 12;
  else if (period === 'dem') hour = hour === 12 ? 0 : hour >= 6 && hour < 12 ? hour + 12 : hour;
  else if (period === 'sang' && hour === 12) hour = 0;
  if (hour === 24) hour = 0;
  if (hour < 0 || hour > 23) return undefined;
  const p = world.parts();
  const nowMs = world.currentTime().getTime();
  // Day: "mai" -> 1, "ngày kia/mốt" -> 2, a weekday ("thứ hai".."chủ nhật") -> its next date.
  const dayWord = hit[8] ? foldVietnamese(hit[8]) : '';
  const weekdays = ['chu nhat', 'thu hai', 'thu ba', 'thu tu', 'thu nam', 'thu sau', 'thu bay'];
  const folded = foldVietnamese(text);
  const weekday = weekdays.findIndex(w => new RegExp(`(?<![a-z])${w}(?![a-z])`).test(folded));
  let offsets = [0, 1];
  if (/kia|mot/.test(dayWord)) offsets = [2];
  else if (/mai/.test(dayWord)) offsets = [1];
  else if (weekday >= 0) {
    const ahead = (weekday - p.weekday + 7) % 7;
    offsets = ahead === 0 ? [0, 7] : [ahead];
  }
  const candidates: Date[] = [];
  for (const offset of offsets) {
    const hours = period || hour >= 12 ? [hour] : [hour, hour + 12]; // "3 giờ" = the next 3:00 or 15:00
    for (const h of hours) candidates.push(world.localInstant(p.year, p.month, p.day + offset, h, minute));
  }
  const at = candidates.filter(d => d.getTime() > nowMs + 5_000).sort((a, b) => a.getTime() - b.getTime())[0];
  return at ? { at, match: hit[0] } : undefined;
}

/** What to remind about: "nhắc anh uống nước sau 20 phút" -> "uống nước". */
function reminderLabel(text: string, accented: boolean, timeMatch: string): string {
  const src = (pattern: string) => (accented ? pattern : foldVietnamese(pattern));
  const at = new RegExp(`${src('nhắc')}(?: ${src(PRONOUN)})?(?: ${src('là')})?`, 'u').exec(text);
  if (!at) return '';
  let label = text.slice(at.index + at[0].length).replace(timeMatch, ' ').replace(/\s+/g, ' ').trim();
  // Filler words only at the edges: "uống nước sau" -> "uống nước", but "đi học" keeps "đi".
  const lead = src('sau|trong|lúc|vào lúc|vào|là|giúp|cái');
  const tail = src('sau|trong|lúc|vào lúc|nữa|giúp (?:anh|em|tôi|mình)|giúp|với|nhé|nha|nhá|nhe|đi|ạ|nhá');
  for (let i = 0; i < 3; i++) {
    label = label.replace(new RegExp(`^(?:${lead})(?:\\s+|$)`, 'u'), '')
      .replace(new RegExp(`(?:^|\\s+)(?:${tail})$`, 'u'), '').trim();
  }
  return label.slice(0, 60);
}

export function parseSchedule(input: string, world: WorldInfo): ScheduleCommand | undefined {
  const m = matcher(input);
  const text = m.text;
  const pomodoro = /(?<![a-z])[pb]o ?-?mo ?-?do ?-?ro(?![a-z])/.test(foldVietnamese(text)) ||
    m.has('(?:bắt đầu|bật|chế độ|hẹn giờ|vào chế độ) (?:học |làm việc )?tập trung');
  // "nhắc" is a request only near the start ("nhắc anh ...", "em nhắc anh ...") or as "X phút nữa nhắc";
  // narration ("mẹ nhắc anh học bài", "hôm qua em nhắc anh") is chat.
  const remind = !m.has('hôm qua|hôm trước|lúc nãy') &&
    (new RegExp(`^(?:(?:${m.accented ? 'em|hãy|làm ơn|nhớ|giúp anh|giúp em|đặt' : 'em|hay|lam on|nho|giup anh|giup em|dat'}) )*${m.accented ? 'nhắc' : 'nhac'}(?![\\p{L}])`, 'u').test(m.core) ||
     m.has('nữa (?:thì )?nhắc'));
  const target = m.has('báo thức|đánh thức|gọi (?:anh|em|tôi|mình|chị) dậy') ? 'alarm' :
    pomodoro ? 'pomodoro' : m.has('hẹn giờ|bấm giờ|đếm ngược|đặt giờ|timer') || remind ? 'timer' : undefined;

  // Cancel only when the verb is right before the target ("hủy hẹn giờ", "tắt báo thức",
  // "dừng pomodoro", "hủy hết"); "nhắc anh tắt bếp sau 10 phút" is a new reminder.
  const cancelVerb = 'hủy|huỷ|xóa|xoá|bỏ|thôi|dừng|tắt|ngừng|stop|cancel';
  const cancelTarget = 'hẹn giờ|báo thức|pomodoro|chế độ tập trung|tập trung|nhắc nhở|lời nhắc|đếm ngược|timer|alarm';
  if (m.has(`(?:${cancelVerb}) (?:hết |tất cả |cái |các |mọi )?(?:${cancelTarget})`) || m.has(`(?:${cancelVerb}) (?:hết|tất cả)$`) ||
      /^(?:huy|xoa|bo|dung|tat) (?:het|tat ca)(?: (?:di|nhe|nha|a))?$/.test(foldVietnamese(m.core))) {
    const kind = m.has('hết|tất cả') ? 'all' : m.has('báo thức|alarm') ? 'alarm' :
      m.has('pomodoro|tập trung') || pomodoro ? 'pomodoro' : 'timer';
    return { op: 'cancel', kind };
  }
  const bareRemaining = new RegExp(`^(?:${m.accented ? 'còn bao lâu|còn mấy phút|còn bao nhiêu phút' : 'con bao lau|con may phut|con bao nhieu phut'})(?: ${m.accented ? 'nữa' : 'nua'})?$`, 'u').test(m.core);
  if (bareRemaining || (target && m.has('còn bao lâu|còn mấy phút|còn bao nhiêu phút|còn bao nhiêu thời gian|lúc mấy giờ|mấy giờ|nào chưa|những gì|bao nhiêu cái'))) {
    return { op: 'status' };
  }

  if (target === 'pomodoro') {
    if (m.has('không|chưa|là gì|là sao|thế nào')) return undefined; // "pomodoro là gì?" is a question for Qwen
    const focus = parseDuration(text.replace(new RegExp(`${m.accented ? 'nghỉ' : 'nghi'} .*$`, 'u'), ''), m.accented);
    const rest = new RegExp(`${m.accented ? 'nghỉ' : 'nghi'} (.*)$`, 'u').exec(text);
    const restMs = rest ? parseDuration(rest[1], m.accented)?.ms : undefined;
    const cycles = new RegExp(`(${m.accented ? NUMBER_WORD : foldVietnamese(NUMBER_WORD)}) (?:${m.accented ? 'lượt|vòng|hiệp|lần' : 'luot|vong|hiep|lan'})`, 'u').exec(text);
    const focusMin = focus ? Math.round(focus.ms / 60_000) : 25;
    const breakMin = restMs ? Math.round(restMs / 60_000) : 5;
    const count = cycles ? vietnameseNumber(cycles[1]) : 4;
    if (!(focusMin >= 1 && focusMin <= 120 && breakMin >= 1 && breakMin <= 60 && count && count >= 1 && count <= 8)) return undefined;
    return { op: 'pomodoro', focusMin, breakMin, cycles: count };
  }
  const afterCue = new RegExp(`^${m.accented ? 'sau' : 'sau'} .+ (?:${m.accented ? 'gọi|báo|nhắc' : 'goi|bao|nhac'})(?![\p{L}])`, 'u').test(m.core);
  if (!target && !m.has('nữa (?:gọi|báo|nhắc)') && !afterCue) return undefined;
  // Alarm: an explicit clock time ("lúc 6 giờ", "6 giờ sáng", báo thức...).
  const wantsClock = target === 'alarm' || m.has('lúc|vào lúc') ||
    new RegExp(`${m.accented ? 'giờ' : 'gio'}(?: [\\p{L}\\d]+){0,3} (?:${m.accented ? 'sáng|trưa|chiều|tối|đêm' : 'sang|trua|chieu|toi|dem'})`, 'u').test(text);
  if (wantsClock) {
    const clock = parseClock(text, m.accented, world);
    if (clock) return { op: 'alarm', at: clock.at, label: target === 'alarm' ? '' : reminderLabel(text, m.accented, clock.match) };
    // "báo thức sau 30 phút", "20 phút nữa gọi anh dậy": a relative alarm is a timer.
    if (target === 'alarm' && !parseDuration(text, m.accented)) return undefined;
  }
  const duration = parseDuration(text, m.accented);
  if (!duration || duration.ms < 5_000 || duration.ms > 24 * 3_600_000) return undefined;
  return { op: 'timer', ms: duration.ms, label: reminderLabel(text, m.accented, duration.match) };
}

/** "1 tiếng 5 phút", "30 giây". */
export function spokenDuration(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(total / 3600), min = Math.floor(total / 60) % 60, s = total % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} tiếng`);
  if (min) parts.push(`${min} phút`);
  if (s && !h) parts.push(`${s} giây`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// Morning briefing
// ---------------------------------------------------------------------------
export function isBriefingRequest(input: string): boolean {
  const m = matcher(input);
  if (m.has('không|chưa|là gì')) return false;
  return m.has('chào buổi sáng|buổi sáng tốt lành|bản tin sáng|bản tin hôm nay|bản tin buổi sáng|đọc bản tin|' +
    'tóm tắt hôm nay|tóm tắt ngày hôm nay|báo cáo hôm nay|good morning|morning briefing');
}
