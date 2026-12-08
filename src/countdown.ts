import type { ExamCountdown } from './api';

export const COUNTDOWN_COLORS = [
  { value: '#c8785a', label: '暖橙' },
  { value: '#5b7f9c', label: '雾蓝' },
  { value: '#6f8f6a', label: '松绿' },
  { value: '#8a6b9b', label: '暮紫' },
  { value: '#b28a4e', label: '秋金' },
  { value: '#4f8a84', label: '青绿' },
] as const;

export const DEFAULT_COUNTDOWN_COLOR = COUNTDOWN_COLORS[0].value;

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}

function todayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function localDateValue(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function effectiveIncludeExamDay(
  countdown: Pick<ExamCountdown, 'includeExamDay'>,
  globalDefault: boolean,
): boolean {
  return countdown.includeExamDay == null ? globalDefault : countdown.includeExamDay;
}

export type CountdownState =
  | { status: 'today'; days: 0 }
  | { status: 'future'; days: number }
  | { status: 'past'; days: number };

export function countdownState(
  countdown: Pick<ExamCountdown, 'examDate' | 'includeExamDay'>,
  globalDefault: boolean,
): CountdownState {
  const target = parseDateOnly(countdown.examDate);
  const today = todayDate();
  const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return { status: 'today', days: 0 };
  if (diff > 0) {
    return {
      status: 'future',
      days: effectiveIncludeExamDay(countdown, globalDefault) ? diff + 1 : diff,
    };
  }
  return { status: 'past', days: Math.abs(diff) };
}

export function countdownValueText(countdown: ExamCountdown, globalDefault: boolean): string {
  const state = countdownState(countdown, globalDefault);
  if (state.status === 'today') return '今天考试';
  if (state.status === 'future') return `还剩 ${state.days} 天`;
  return `已经过 ${state.days} 天`;
}

export function formatCountdownDate(value: string): string {
  const [year, month, day] = value.split('-');
  return `${year}.${month}.${day}`;
}

export function sortByExamDate(countdowns: ExamCountdown[]): ExamCountdown[] {
  return countdowns
    .slice()
    .sort((a, b) => a.examDate.localeCompare(b.examDate) || a.createdAt.localeCompare(b.createdAt));
}
