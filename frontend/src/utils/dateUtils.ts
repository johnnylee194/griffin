export type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'lateNight';

// 与后端 backend/src/utils/time.ts 保持完全一致的边界定义（各时段截止线宽限 1 小时）
export const DAY_CUTOFF_SECONDS = 8 * 3600;       // 08:00:00 逻辑日切
export const EVENING_END_SECONDS = 1 * 3600;      // 次日 01:00:00 晚上场截止
export const MORNING_END_SECONDS = 13 * 3600;     // 13:00:00 上午场截止
export const AFTERNOON_END_SECONDS = 19 * 3600;   // 19:00:00 下午场截止

export interface TimeSlotMeta {
  key: TimeSlot;
  label: string;
  fullLabel: string;
  rangeText: string;
  icon: string;
  quickTime: string;
}

export const TIME_SLOT_CONFIG: readonly TimeSlotMeta[] = [
  { key: 'morning', label: '上午', fullLabel: '上午场', rangeText: '08:00-13:00', icon: '🌅', quickTime: '11:00' },
  { key: 'afternoon', label: '下午', fullLabel: '下午场', rangeText: '13:00-19:00', icon: '🌆', quickTime: '17:00' },
  { key: 'evening', label: '晚上', fullLabel: '晚上场', rangeText: '19:00-01:00', icon: '🌙', quickTime: '23:00' },
  { key: 'lateNight', label: '凌晨', fullLabel: '凌晨场', rangeText: '01:00-08:00', icon: '🌌', quickTime: '02:00' },
] as const;

export const TIME_SLOT_MAP: Record<TimeSlot, TimeSlotMeta> = {
  morning: TIME_SLOT_CONFIG[0],
  afternoon: TIME_SLOT_CONFIG[1],
  evening: TIME_SLOT_CONFIG[2],
  lateNight: TIME_SLOT_CONFIG[3],
};

/**
 * 解析时间字符串或 Date，返回东八区（UTC+8）墙上时间的年月日时分秒。
 * - 无时区后缀的 "YYYY-MM-DDTHH:mm(:ss)" / "YYYY-MM-DD HH:mm(:ss)" 直接按字面解析；
 * - 带 Z/时区偏移的字符串或 Date 对象按 UTC+8 换算。
 * 与后端 backend/src/utils/time.ts 保持完全一致。
 */
export function parseWallClockParts(dateInput?: string | Date) {
  if (
    typeof dateInput === 'string' &&
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(dateInput) &&
    !dateInput.endsWith('Z') &&
    !/[+-]\d{2}:\d{2}$/.test(dateInput)
  ) {
    const [datePart, timePart] = dateInput.split(/[T ]/);
    const [year, month, day] = datePart.split('-').map(Number);
    const [hour = 0, minute = 0, second = 0] = timePart.split(':').map(Number);
    return { year, month, day, hour, minute, second: Math.floor(second) };
  }

  const d = dateInput ? new Date(dateInput) : new Date();
  const chinaTime = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  return {
    year: chinaTime.getUTCFullYear(),
    month: chinaTime.getUTCMonth() + 1,
    day: chinaTime.getUTCDate(),
    hour: chinaTime.getUTCHours(),
    minute: chinaTime.getUTCMinutes(),
    second: chinaTime.getUTCSeconds(),
  };
}

export function formatYMD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLogicalDateFromDate(d: Date = new Date()): Date {
  const { year, month, day, hour, minute, second } = parseWallClockParts(d);
  const totalSeconds = hour * 3600 + minute * 60 + second;
  const copy = new Date(year, month - 1, day);
  if (totalSeconds <= DAY_CUTOFF_SECONDS) {
    copy.setDate(copy.getDate() - 1);
  }
  return copy;
}

export function getLogicalDateString(dateInput?: string | Date): string {
  const { year, month, day, hour, minute, second } = parseWallClockParts(dateInput);
  const ts = hour * 3600 + minute * 60 + second;
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (ts <= DAY_CUTOFF_SECONDS) {
    utcDate.setUTCDate(utcDate.getUTCDate() - 1);
  }
  return `${utcDate.getUTCFullYear()}-${String(utcDate.getUTCMonth() + 1).padStart(2, '0')}-${String(utcDate.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 获取时段（各时段截止线宽限 1 小时）：
 * (08:00:00, 13:00:00] -> 'morning' (上午场)
 * (13:00:00, 19:00:00] -> 'afternoon' (下午场)
 * (19:00:00, 23:59:59] 及 [00:00:00, 01:00:00] -> 'evening' (晚上场)
 * (01:00:00, 08:00:00] -> 'lateNight' (凌晨场)
 */
export function getTimeSlot(dateInput: string | Date): TimeSlot {
  const { hour, minute, second } = parseWallClockParts(dateInput);
  const ts = hour * 3600 + minute * 60 + second;
  if (ts <= EVENING_END_SECONDS) return 'evening';
  if (ts <= DAY_CUTOFF_SECONDS) return 'lateNight';
  if (ts <= MORNING_END_SECONDS) return 'morning';
  if (ts <= AFTERNOON_END_SECONDS) return 'afternoon';
  return 'evening';
}

/**
 * 判断给定时间对应的逻辑日是“今天”、“昨天”还是其他日期
 */
export function resolveQuickDateSelection(dateInput: string | Date): 'today' | 'yesterday' | null {
  const logicalDate = getLogicalDateString(dateInput);
  const logicalToday = getLogicalDateString();
  if (logicalDate === logicalToday) return 'today';

  const d = getLogicalDateFromDate();
  d.setDate(d.getDate() - 1);
  if (logicalDate === formatYMD(d)) return 'yesterday';
  return null;
}

/**
 * 将 Date 或时间字符串格式化为 datetime-local 输入框所需的 "YYYY-MM-DDTHH:mm"
 */
export function formatDateTimeLocal(dateInput?: string | Date): string {
  const { year, month, day, hour, minute } = parseWallClockParts(dateInput);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * 用于 NewGamePage / EditGamePage 快捷按钮联动：
 * 根据所选逻辑日 (基准逻辑日期 YYYY-MM-DD) 和所选时段，
 * 返回 datetime-local 所需的 "YYYY-MM-DDTHH:mm" 字符串。
 * 规则：若时间在 <= 08:00（包含 00:00-01:00 晚上场及 01:00-08:00 凌晨场），自然日需要在逻辑日基础上 +1 天。
 */
export function buildQuickGameTime(
  logicalBaseDateStr: string,
  timeSlot: TimeSlot | null,
  fallbackTimePart: string = '18:00'
): string {
  const [y, m, d] = logicalBaseDateStr.split('-').map(Number);
  const targetDate = new Date(y, m - 1, d);

  const timePart = timeSlot ? TIME_SLOT_MAP[timeSlot].quickTime : fallbackTimePart;
  const [hh, mm] = timePart.split(':').map(Number);
  if (hh * 60 + (mm || 0) <= DAY_CUTOFF_SECONDS / 60) {
    targetDate.setDate(targetDate.getDate() + 1);
  }
  return `${formatYMD(targetDate)}T${timePart}`;
}
