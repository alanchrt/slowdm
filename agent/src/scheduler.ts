import type { ScheduleResponse, ScheduleEntry, PolicyConfig } from './api';

function parseTime(time: string | undefined): { hours: number; minutes: number } {
  if (!time) return { hours: 0, minutes: 0 };
  const [h, m] = time.split(':').map(Number);
  return { hours: h, minutes: m };
}

function timeToMinutes(hours: number, minutes: number): number {
  return hours * 60 + minutes;
}

function isTimeInRange(current: number, start: number, end: number): boolean {
  if (start <= end) {
    return current >= start && current < end;
  }
  // Overnight range (e.g., 22:00 - 06:00)
  return current >= start || current < end;
}

// Represent wall time as UTC fields, independent of the device timezone and date parser.
function wallTime(timeZone: string, date: Date): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(p => [p.type, Number(p.value)]));
  return new Date(Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute));
}

export type ActivePolicyResult = {
  policyName: string;
  config: PolicyConfig;
};

export function evaluateSchedules(data: ScheduleResponse, now = new Date()): ActivePolicyResult {
  const active: { name: string; config: PolicyConfig; priority: number }[] = [];

  for (const schedule of data.schedules) {
    if (!schedule.enabled) continue;

    const local = wallTime(schedule.timezone, now);
    const dayOfWeek = local.getUTCDay();
    const currentMinutes = timeToMinutes(local.getUTCHours(), local.getUTCMinutes());
    const startMinutes = timeToMinutes(...Object.values(parseTime(schedule.startTime)) as [number, number]);
    const endMinutes = timeToMinutes(...Object.values(parseTime(schedule.endTime)) as [number, number]);

    const daysOfWeek = schedule.daysOfWeek;
    const inRange = isTimeInRange(currentMinutes, startMinutes, endMinutes);
    const afterMidnight = startMinutes > endMinutes && currentMinutes < endMinutes;
    const dayMatch = daysOfWeek.includes(afterMidnight ? (dayOfWeek + 6) % 7 : dayOfWeek);

    if (dayMatch && inRange) {
      active.push({
        name: schedule.policy.name,
        config: schedule.policy.config,
        priority: schedule.priority,
      });
    }
  }

  if (active.length === 0) {
    return {
      policyName: data.defaultPolicy.name,
      config: data.defaultPolicy.config,
    };
  }

  active.sort((a, b) => b.priority - a.priority);
  return { policyName: active[0].name, config: active[0].config };
}

export type TransitionEvent = {
  timeMs: number;
  policyName: string;
  config: PolicyConfig;
};

/**
 * Calculate upcoming schedule transition times (next 24 hours).
 * Returns times when a schedule starts or ends, with the policy that should be active after that transition.
 */
export function getUpcomingTransitions(data: ScheduleResponse, lookAheadMs: number = 24 * 60 * 60 * 1000): TransitionEvent[] {
  const now = Date.now();
  const times = new Set<number>();
  for (const schedule of data.schedules) {
    if (!schedule.enabled) continue;
    for (const time of getNextTransitionTimes(schedule, now, lookAheadMs)) times.add(time);
  }

  // An end alarm must apply the next active policy, including overlapping schedules or the default.
  return [...times].sort((a, b) => a - b).map(timeMs => ({
    timeMs,
    ...evaluateSchedules(data, new Date(timeMs)),
  }));
}

function getNextTransitionTimes(
  schedule: ScheduleEntry,
  nowMs: number,
  lookAheadMs: number
): number[] {
  const times: number[] = [];
  const end = nowMs + lookAheadMs;

  if (!schedule.startTime || !schedule.endTime) return times;

  // Include yesterday's overnight schedule. Treat the local calendar date as UTC
  // while constructing wall times so the device timezone is not applied twice.
  const midnight = wallTime(schedule.timezone, new Date(nowMs)).setUTCHours(0, 0, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;
  for (let offset = -1; offset <= Math.ceil(lookAheadMs / dayMs); offset++) {
    const day = midnight + offset * dayMs;
    if (!schedule.daysOfWeek.includes(new Date(day).getUTCDay())) continue;

    const start = parseTime(schedule.startTime);
    const finish = parseTime(schedule.endTime);
    const startMs = day + timeToMinutes(start.hours, start.minutes) * 60000;
    let endMs = day + timeToMinutes(finish.hours, finish.minutes) * 60000;
    if (endMs < startMs) endMs += dayMs;
    for (const target of [startMs, endMs]) {
      const approx = target - getTimezoneOffsetMs(schedule.timezone, new Date(target));
      const instant = target - getTimezoneOffsetMs(schedule.timezone, new Date(approx));
      if (instant > nowMs && instant < end) times.push(instant);
    }
  }

  return times;
}

function getTimezoneOffsetMs(timezone: string, date: Date): number {
  // Get the offset between UTC and the target timezone
  return wallTime(timezone, date).getTime() - date.getTime();
}
