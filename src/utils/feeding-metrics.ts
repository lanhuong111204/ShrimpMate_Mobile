export interface FeedingRecordLike {
  status?: string | null;
  safetyDecision?: string | null;
  requestedAmountKg?: number | string | null;
  actualAmountKg?: number | string | null;
  startedAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export interface FeedingScheduleLike {
  isEnabled?: boolean | null;
  daysOfWeek?: Array<number | string> | null;
  feedAmountKg?: number | string | null;
}

export interface TodayFeedingSummary {
  pondId?: string;
  dateKey: string;
  totalFedTodayKg: number;
  dispensedSessionsToday: number;
  runningSessionsToday: number;
  enabledSchedulesTodayCount: number;
  targetTodayKg: number;
  remainingTargetTodayKg: number;
}

export function toNumOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function getLocalDateKey(dateInput: Date | string | number = new Date()): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDispensedAmountKg(record: FeedingRecordLike | null | undefined): number {
  if (!record) return 0;
  const status = String(record.status ?? '').toLowerCase();
  const actual = toNumOrNull(record.actualAmountKg);
  const requested = toNumOrNull(record.requestedAmountKg);

  if (status === 'completed') {
    return Math.max(0, actual ?? requested ?? 0);
  }
  if (status === 'running' || status === 'in_progress') {
    return Math.max(0, actual ?? 0);
  }
  if (status === 'stopped') {
    if (String(record.safetyDecision ?? '').toLowerCase() === 'blocked') {
      return 0;
    }
    if (actual !== null && actual > 0) {
      return actual;
    }
    return 0;
  }
  return 0;
}

export function isDispensedFeedingRecord(record: FeedingRecordLike | null | undefined): boolean {
  if (!record) return false;
  const status = String(record.status ?? '').toLowerCase();
  if (status === 'completed') {
    return true;
  }
  if (status === 'stopped') {
    if (String(record.safetyDecision ?? '').toLowerCase() === 'blocked') {
      return false;
    }
    const actual = toNumOrNull(record.actualAmountKg);
    return actual !== null && actual > 0;
  }
  return false;
}

export function isScheduledForDay(
  schedule: FeedingScheduleLike | null | undefined,
  dayOfWeek: number,
): boolean {
  if (!schedule || schedule.isEnabled === false) {
    return false;
  }
  if (!Array.isArray(schedule.daysOfWeek) || schedule.daysOfWeek.length === 0) {
    return true;
  }
  return schedule.daysOfWeek.map(Number).includes(dayOfWeek);
}

export function summarizeTodayFeeding(
  schedules: FeedingScheduleLike[] = [],
  records: FeedingRecordLike[] = [],
  referenceDate: Date = new Date(),
): TodayFeedingSummary {
  const dateKey = getLocalDateKey(referenceDate);
  const todayDay = referenceDate.getDay();

  const todayRecords = records.filter((r) => {
    const ts = r.startedAt || r.createdAt;
    return Boolean(ts) && getLocalDateKey(ts as Date | string) === dateKey;
  });

  const totalFedTodayKg = Number(
    todayRecords.reduce((sum, r) => sum + getDispensedAmountKg(r), 0).toFixed(2),
  );
  const dispensedSessionsToday = todayRecords.filter(isDispensedFeedingRecord).length;
  const runningSessionsToday = todayRecords.filter((r) => {
    const st = String(r.status ?? '').toLowerCase();
    return st === 'running' || st === 'in_progress';
  }).length;

  const todaySchedules = schedules.filter((s) => isScheduledForDay(s, todayDay));
  const enabledSchedulesTodayCount = todaySchedules.length;
  const targetTodayKg = Number(
    todaySchedules
      .reduce((sum, s) => sum + Math.max(0, toNumOrNull(s.feedAmountKg) ?? 0), 0)
      .toFixed(2),
  );
  const remainingTargetTodayKg = Number(Math.max(0, targetTodayKg - totalFedTodayKg).toFixed(2));

  return {
    dateKey,
    totalFedTodayKg,
    dispensedSessionsToday,
    runningSessionsToday,
    enabledSchedulesTodayCount,
    targetTodayKg,
    remainingTargetTodayKg,
  };
}
