import type { PracticeQuestion, QuestionOption, QuestionImage } from './api';

export const FORMAT_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

export function normalizeAnswer(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .replace(/[，。；：、！？,.;:!?（）()【】\[\]{}《》"'“”‘’·\-—_]/g, '')
    .toLowerCase();
}

export function displayAnswer(question: PracticeQuestion, answer: unknown): string {
  if (answer == null || answer === '') return '未作答';
  if (question.format === 'multiple') {
    return Array.isArray(answer) ? answer.join('、') : String(answer);
  }
  if (question.format === 'truefalse') return answer === true || answer === 'true' ? '正确' : '错误';
  if (question.format === 'fill') {
    const list = Array.isArray(answer) ? answer : [];
    return list.map((item, index) => `【${question.blanks[index]?.id || index + 1}】${item || '（空）'}`).join('  ');
  }
  if (question.format === 'matching') {
    if (!answer || typeof answer !== 'object') return '未作答';
    return Object.entries(answer as Record<string, string>)
      .map(([left, right]) => `${left} → ${right || '（空）'}`)
      .join('  ');
  }
  if (question.format === 'sorting') {
    return Array.isArray(answer) ? answer.join(' → ') : String(answer);
  }
  return String(answer);
}

export function correctAnswerText(question: PracticeQuestion): string {
  if (question.format === 'subjective') return question.referenceAnswer || '见参考答案';
  if (question.format === 'fill') {
    return question.blanks
      .map((blank) => `【${blank.id}】${blank.answers.join(' / ')}`)
      .join('  ');
  }
  if (question.format === 'matching') {
    const answer = question.answer && typeof question.answer === 'object'
      ? (question.answer as Record<string, string>)
      : {};
    return Object.entries(answer).map(([left, right]) => `${left} → ${right}`).join('  ');
  }
  if (question.format === 'sorting') {
    return Array.isArray(question.answer) ? question.answer.join(' → ') : '';
  }
  if (question.format === 'truefalse') return question.answer === true ? '正确' : '错误';
  if (question.format === 'multiple') {
    return Array.isArray(question.answer) ? question.answer.join('、') : '';
  }
  return String(question.answer ?? '');
}

export function checkAnswer(question: PracticeQuestion, answer: unknown): boolean | null {
  if (question.format === 'subjective') return null;
  if (!isAnswered(question, answer)) return false;
  if (question.format === 'single') {
    return normalizeAnswer(answer) === normalizeAnswer(question.answer);
  }
  if (question.format === 'multiple') {
    const actual = Array.isArray(answer) ? answer.map(normalizeAnswer).sort() : [];
    const expected = Array.isArray(question.answer) ? question.answer.map(normalizeAnswer).sort() : [];
    return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
  }
  if (question.format === 'truefalse') {
    const actual = typeof answer === 'boolean' ? answer : answer === 'true';
    return actual === Boolean(question.answer);
  }
  if (question.format === 'fill') {
    const actual = Array.isArray(answer) ? answer : [];
    if (actual.length !== question.blanks.length) return false;
    return question.blanks.every((blank, index) => {
      const value = normalizeAnswer(actual[index]);
      return Boolean(value) && blank.answers.some((candidate) => normalizeAnswer(candidate) === value);
    });
  }
  if (question.format === 'matching') {
    if (!answer || typeof answer !== 'object') return false;
    const actual = answer as Record<string, string>;
    const expected = question.answer && typeof question.answer === 'object'
      ? (question.answer as Record<string, string>)
      : {};
    return question.left.every((item) => actual[item.id] === expected[item.id]);
  }
  if (question.format === 'sorting') {
    const actual = Array.isArray(answer) ? answer.map(String) : [];
    const expected = Array.isArray(question.answer) ? question.answer.map(String) : [];
    return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
  }
  return false;
}

export function isAnswered(question: PracticeQuestion, answer: unknown): boolean {
  if (question.format === 'multiple') return Array.isArray(answer) && answer.length > 0;
  if (question.format === 'truefalse') return typeof answer === 'boolean';
  if (question.format === 'fill') return Array.isArray(answer) && answer.some((item) => String(item || '').trim());
  if (question.format === 'matching') {
    return Boolean(answer && typeof answer === 'object' && Object.values(answer as Record<string, string>).some(Boolean));
  }
  if (question.format === 'sorting') return Array.isArray(answer) && answer.length > 0;
  if (question.format === 'subjective') return Boolean(String(answer ?? '').trim());
  return String(answer ?? '').trim().length > 0;
}

export function shuffle<T>(list: T[]): T[] {
  const next = list.slice();
  for (let index = next.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}

export function optionHasContent(option: QuestionOption): boolean {
  return Boolean(option.text?.trim() || option.images?.length);
}

export function firstImage(images?: QuestionImage[]): QuestionImage | null {
  return images?.length ? images[0] : null;
}
