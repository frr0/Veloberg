export interface SleepScheduleSummary {
  avgBedtime: string;
  avgWakeTime: string;
  avgBedHour: number;
  avgWakeHour: number;
  bedtimeSpreadMins: number | null;
}

/**
 * Parse a local wall-clock "HH:MM" string (00-23, 00-59) into minutes since midnight.
 */
export function parseHHMM(value: string | undefined | null): number | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
  return hours * 60 + mins;
}

/**
 * Format a continuous hour value (may be >= 24 or negative) into zero-padded "HH:MM".
 */
export function formatClockHours(hours: number): string {
  const totalMins = Math.round(hours * 60);
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Map a sleep window into continuous hours with bedtime in [12, 36) and wake time > bedtime.
 * Assumes nocturnal sleep not straddling the noon boundary; rejects impossible windows (<= 0h or > 20h).
 */
export function sleepWindowHours(
  startLocal: string | undefined,
  endLocal: string | undefined
): [number, number] | null {
  const startMins = parseHHMM(startLocal);
  const endMins = parseHHMM(endLocal);
  if (startMins === null || endMins === null) return null;

  let startH = startMins / 60;
  if (startH < 12) startH += 24;

  let endH = endMins / 60;
  while (endH <= startH) endH += 24;

  const duration = endH - startH;
  if (duration <= 0 || duration > 20) return null;

  return [startH, endH];
}

/**
 * Summarize average bedtime, average wake time, and bedtime spread (population SD in minutes).
 */
export function summarizeSleepSchedule(
  rows: Array<{ startHour: number; endHour: number }>
): SleepScheduleSummary | null {
  if (rows.length === 0) return null;

  const avgBedHour = rows.reduce((sum, r) => sum + r.startHour, 0) / rows.length;
  const avgWakeHour = rows.reduce((sum, r) => sum + r.endHour, 0) / rows.length;

  let bedtimeSpreadMins: number | null = null;
  if (rows.length >= 2) {
    const variance =
      rows.reduce((sum, r) => sum + (r.startHour - avgBedHour) ** 2, 0) / rows.length;
    bedtimeSpreadMins = Math.round(Math.sqrt(variance) * 60);
  }

  return {
    avgBedtime: formatClockHours(avgBedHour),
    avgWakeTime: formatClockHours(avgWakeHour),
    avgBedHour,
    avgWakeHour,
    bedtimeSpreadMins,
  };
}
