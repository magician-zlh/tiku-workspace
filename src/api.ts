import { notifyError } from './notify';

export type Role = 'admin' | 'user';

export type User = {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
};

function friendlyErrorMessage(status: number, raw?: string): string {
  const message = String(raw || '').trim();
  if (/[\u4e00-\u9fa5]/.test(message)) return message;
  if (message.includes('FST_ERR_CTP_EMPTY_JSON_BODY')) return '请求内容不能为空';
  if (message.includes('FST_ERR_CTP_INVALID_JSON_BODY')) return '请求内容格式不正确';
  if (message.includes('FST_REQ_FILE_TOO_LARGE') || status === 413) return '上传内容过大，请压缩后重试';
  const messages: Record<number, string> = {
    400: '请求内容有误，请检查后重试',
    401: '登录状态已失效，请重新登录',
    403: '当前账号没有权限执行此操作',
    404: '请求的内容不存在，可能已被移除',
    405: '当前操作不受支持',
    409: '数据存在冲突，请刷新后重试',
    415: '文件或请求格式不受支持',
    422: '提交的内容不符合要求',
    429: '操作太频繁，请稍后再试',
    500: '服务器内部错误，请稍后重试',
    502: '本地服务暂时不可用，请稍后重试',
    503: '本地服务正在忙，请稍后重试',
  };
  return messages[status] || '操作失败，请稍后重试';
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const hasBody = options.body != null && !isForm;
  let response: Response;
  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      headers: {
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
      ...options,
    });
  } catch {
    const message = '无法连接本地服务，请确认应用仍在运行后重试';
    const silent = path === '/api/auth/me' || path === '/api/auth/logout' || path === '/api/setup/status';
    if (!silent) notifyError(message);
    throw new Error(message);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = friendlyErrorMessage(response.status, data?.error);
    const silent = path === '/api/auth/me' || path === '/api/auth/logout' || path === '/api/setup/status';
    if (!silent) {
      notifyError(message);
      if (response.status === 401 && !path.startsWith('/api/auth/') && !path.startsWith('/api/setup/')) {
        window.dispatchEvent(new Event('app-auth-expired'));
      }
    }
    throw new Error(message);
  }
  return data as T;
}

async function requestBlob(path: string): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: 'same-origin' });
  } catch {
    const message = '无法连接本地服务，请确认应用仍在运行后重试';
    notifyError(message);
    throw new Error(message);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = friendlyErrorMessage(response.status, data?.error);
    notifyError(message);
    if (response.status === 401) window.dispatchEvent(new Event('app-auth-expired'));
    throw new Error(message);
  }
  return response.blob();
}

export const api = {
  setupStatus: () => request<{ needsSetup: boolean; userCount: number }>('/api/setup/status'),
  setupAdmin: (payload: { username: string; displayName: string; password: string }) =>
    request<{ user: User }>('/api/setup/admin', { method: 'POST', body: JSON.stringify(payload) }),
  login: (payload: { username: string; password: string }) =>
    request<{ user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  me: () => request<{ user: User }>('/api/auth/me'),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  users: () => request<{ users: User[] }>('/api/admin/users'),
  createUser: (payload: { username: string; displayName: string; password: string; role: Role }) =>
    request<{ user: User }>('/api/admin/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id: string, payload: { displayName?: string; status?: 'active' | 'disabled'; password?: string }) =>
    request<{ user: User }>(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  resetSystem: (confirm: string) =>
    request<{ ok: true; needsSetup: true }>('/api/admin/reset', {
      method: 'POST',
      body: JSON.stringify({ confirm }),
    }),
};


export type DailyPlanTask = {
  bankId: string;
  count: number;
};

export type UserSettings = {
  dailyPlan?: DailyPlanTask[];
  fontSize?: number;
  fontFamily?: string;
  sidebarFontSize?: number;
  titleFontSize?: number;
  passageFontSize?: number;
  optionFontSize?: number;
  uiFontSize?: number;
  pageTitleFontSize?: number;
  pageSubtitleFontSize?: number;
  sectionTitleFontSize?: number;
  buttonFontSize?: number;
  passageLineHeight?: number;
  optionLineHeight?: number;
  analysisLineHeight?: number;
  answerLineHeight?: number;
  uiLineHeight?: number;
  lineHeight?: number;
  theme?: 'light' | 'dark' | 'system';
  dailyGoal?: number;
  dailyMinutes?: number;
  sidebarCollapsed?: boolean;
  countdownIncludeExamDay?: boolean;
};

export const settingsApi = {
  get: () => request<{ settings: UserSettings | null }>('/api/settings'),
  save: (settings: UserSettings) =>
    request<{ ok: true }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    }),
};

export type ExamCountdown = {
  id: string;
  name: string;
  examDate: string;
  note: string;
  color: string;
  includeExamDay: boolean | null;
  createdAt: string;
  updatedAt: string;
};

export type ExamCountdownInput = {
  name: string;
  examDate: string;
  note: string;
  color: string;
  includeExamDay: boolean | null;
};

export type Bank = {
  id: string;
  name: string;
  subject: string;
  module: string;
  description: string;
  prefix: string;
  accent: string;
  icon: string;
  questionCount: number;
  formats: string[];
  createdAt: string;
  updatedAt: string;
};

export type BankChapterProgress = {
  chapter: string;
  total: number;
  done: number;
  wrong: number;
  completion: number;
  accuracy: number;
};

export type BankRecentAttempt = {
  id: string;
  mode: string;
  startedAt: string;
  finishedAt: string;
  correct: number;
  total: number;
  accuracy: number;
  durationSeconds: number;
  scope: string;
};

export type BankOverview = {
  bank: Bank;
  summary: {
    questionCount: number;
    doneCount: number;
    wrongCount: number;
    favoriteCount: number;
    noteCount: number;
    chapterCount: number;
    attemptCount: number;
    accuracy: number;
    completion: number;
    unanswered: number;
  };
  chapters: BankChapterProgress[];
  recent: BankRecentAttempt[];
  suggestion: BankChapterProgress | null;
};

export type QuestionImage = { src: string; alt?: string; width?: number; label?: string };
export type QuestionOption = { key: string; text: string; images?: QuestionImage[] };

export type Question = {
  id: string;
  externalId: string;
  bankId: string;
  attemptCount?: number;
  type: string;
  subtype: string | null;
  format: 'single' | 'multiple' | 'truefalse' | 'fill' | 'matching' | 'sorting' | 'subjective';
  chapter: string;
  section: string | null;
  point: string | null;
  difficulty: string | null;
  source: Record<string, unknown>;
  tags: string[];
  stem: string;
  images: QuestionImage[];
  options: QuestionOption[];
  answer: unknown;
  analysis: string;
  analysisImages: QuestionImage[];
  referenceAnswer: string | null;
  wordLimit: number | null;
  rubric: { point: string; score: number }[];
  dimensions: unknown[];
  blanks: { id: string; label?: string; answers: string[]; placeholder?: string }[];
  left: { id: string; text: string }[];
  right: { id: string; text: string }[];
  items: { id: string; text: string }[];
  materialId: string | null;
  stats: Record<string, unknown>;
  flags: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type Material = {
  id: string;
  externalId: string | null;
  bankId: string;
  title: string;
  text: string;
  images: QuestionImage[];
  source: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type ImportFlag = { flag: string; label: string; count: number };

export type ImportGroupPreview = {
  key: string;
  name: string;
  sourceName: string;
  sourceNames: string[];
  subject: string;
  module: string;
  description: string;
  prefix: string;
  sourceBankId: string;
  action: 'new' | 'append' | 'overwrite' | 'merge';
  targetBankId: string | null;
  targetBankName: string | null;
  questionCount: number;
  added: number;
  duplicates: number;
  renamed: number;
  formats: string[];
  flags: ImportFlag[];
  samples: { externalId: string; stem: string; format: string }[];
  sourceFiles: string[];
  materialCount: number;
};

export type ImportPreview = {
  jobId: string;
  expiresAt: string;
  targetBankId: string;
  totals: {
    groups: number;
    questions: number;
    added: number;
    duplicates: number;
    renamed: number;
    flags: number;
  };
  groups: ImportGroupPreview[];
  fileCount: number;
  files: string[];
};

export type ImportGroupOverride = {
  key: string;
  action?: ImportGroupPreview['action'];
  targetBankId?: string | null;
  name?: string;
  subject?: string;
  module?: string;
  description?: string;
  prefix?: string;
};

export type ImportCommitResult = {
  ok: true;
  firstBankId: string;
  banks: number;
  createdBanks: number;
  appended: number;
  imported: number;
  duplicates: number;
  renamed: number;
};

export type UploadedAsset = { url: string; name: string; filename: string; mime: string; size: number };

export const assetApi = {
  upload: (bankId: string, files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append('files', file, file.name));
    return request<{ assets: UploadedAsset[] }>(`/api/banks/${bankId}/assets`, {
      method: 'POST',
      body: form,
    });
  },
};

export const importApi = {
  analyze: (form: FormData) => request<ImportPreview>('/api/import/analyze', { method: 'POST', body: form }),
  commit: (jobId: string, groups: ImportGroupOverride[]) =>
    request<ImportCommitResult>(`/api/import/${jobId}/commit`, {
      method: 'POST',
      body: JSON.stringify({ groups }),
    }),
  cancel: (jobId: string) => request<{ ok: true }>(`/api/import/${jobId}`, { method: 'DELETE' }),
};


export type PracticeScope = 'bank' | 'wrong' | 'favorites' | 'all' | 'custom' | 'plan';
export type QuizMode = 'practice' | 'exam';

export type PracticeState = {
  wrongCount: number;
  favorite: boolean;
  note: string;
  correctCount: number;
  attemptCount: number;
  lastCorrect: boolean | null;
  lastAnswer: unknown;
  lastAnsweredAt: string | null;
};

export type PracticeQuestion = Question & {
  bankName: string;
  bankSubject: string;
  state: PracticeState;
};

export type PracticeQuestionResponse = {
  questions: PracticeQuestion[];
  total: number;
  materials: Material[];
};

export type PracticeFilters = {
  chapter?: string;
  section?: string;
  type?: string;
  format?: string;
  difficulty?: string;
  materialOnly?: boolean;
  excludeToday?: boolean;
  excludeDone?: boolean;
};

export type QuizSessionData = {
  version: 1;
  id: string;
  bankId: string;
  bankName: string;
  scope: PracticeScope;
  mode: QuizMode;
  ids: string[];
  index: number;
  answers: Record<string, unknown>;
  submitted: Record<string, boolean>;
  results: Record<string, boolean | null>;
  excluded?: Record<string, string[]>;
  startedAt: string;
  elapsedSeconds: number;
  timeLimitSeconds?: number | null;
};

export type Checkin = {
  date: string;
  done: boolean;
  accuracy: number;
  minutes: number;
  goal: number;
  source: 'manual' | 'auto';
  checkedAt: string;
};

export type HeatmapDay = {
  date: string;
  answered: number;
  correct: number;
  sessions: number;
  checkedIn: boolean;
  minutes: number;
  accuracy?: number;
};

export type BankProgress = {
  bankId: string;
  name: string;
  subject: string;
  module: string;
  accent: string;
  questionCount: number;
  doneCount: number;
  todayDoneCount: number;
  wrongCount: number;
  favoriteCount: number;
  attemptCount: number;
  accuracy: number;
};

export type Stats = {
  totals: {
    banks: number;
    questions: number;
    done: number;
    wrong: number;
    favorites: number;
    attempts: number;
    answered: number;
    correct: number;
    accuracy: number;
    sessions: number;
  };
  today: {
    date: string;
    sessions: number;
    answered: number;
    correct: number;
    accuracy: number;
    minutes: number;
    checkedIn: boolean;
    goal: number;
    source: 'manual' | 'auto' | null;
  };
  streak: number;
  usedSince: string;
  heatmap: HeatmapDay[];
  bankProgress: BankProgress[];
};

export type FinishPracticeInput = {
  bankId: string;
  bankName: string;
  mode: string;
  scope: PracticeScope;
  startedAt: string;
  total: number;
  correct: number;
  answered: number;
  durationSeconds: number;
  wrongIds: string[];
};

export const practiceApi = {
  questions: (params: {
    bankId?: string;
    scope?: PracticeScope;
    limit?: number;
    offset?: number;
    order?: 'random' | 'sequence';
    ids?: string[];
    filters?: PracticeFilters;
  }) => {
    const query = new URLSearchParams();
    if (params.bankId) query.set('bankId', params.bankId);
    if (params.scope) query.set('scope', params.scope);
    if (params.limit != null) query.set('limit', String(params.limit));
    if (params.offset != null) query.set('offset', String(params.offset));
    if (params.order) query.set('order', params.order);
    if (params.ids?.length) query.set('ids', params.ids.join(','));
    const filters = params.filters || {};
    if (filters.chapter) query.set('chapter', filters.chapter);
    if (filters.section) query.set('section', filters.section);
    if (filters.type) query.set('type', filters.type);
    if (filters.format) query.set('format', filters.format);
    if (filters.difficulty) query.set('difficulty', filters.difficulty);
    if (filters.materialOnly) query.set('materialOnly', '1');
    if (filters.excludeToday) query.set('excludeToday', '1');
    if (filters.excludeDone) query.set('excludeDone', '1');
    return request<PracticeQuestionResponse>(`/api/practice/questions?${query.toString()}`);
  },
  answer: (questionId: string, correct: boolean, answer: unknown) =>
    request<{ state: PracticeState }>('/api/practice/answer', {
      method: 'POST',
      body: JSON.stringify({ questionId, correct, answer }),
    }),
  toggleFavorite: (id: string, favorite?: boolean) =>
    request<{ favorite: boolean }>(`/api/questions/${id}/favorite`, {
      method: 'POST',
      body: JSON.stringify({ favorite }),
    }),
  updateState: (id: string, payload: { note?: string; favorite?: boolean }) =>
    request<{ state: PracticeState }>(`/api/questions/${id}/state`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  removeStates: (ids: string[], kind: 'wrong' | 'favorite') =>
    request<{ ok: true; removed: number }>('/api/practice/remove', {
      method: 'POST',
      body: JSON.stringify({ ids, kind }),
    }),
  exportWrongMarkdown: () => requestBlob('/api/practice/wrong/export.md'),
  exportFavoritesMarkdown: () => requestBlob('/api/practice/favorites/export.md'),
  finish: (payload: FinishPracticeInput) =>
    request<{ attemptId: string; checkin: Checkin | null; goal: number }>('/api/practice/finish', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSession: () => request<{ session: QuizSessionData | null; updatedAt: string | null }>('/api/practice/session'),
  saveSession: (session: QuizSessionData) =>
    request<{ ok: true }>('/api/practice/session', { method: 'PUT', body: JSON.stringify({ session }) }),
  clearSession: () => request<{ ok: true }>('/api/practice/session', { method: 'DELETE' }),
  checkins: (from?: string, to?: string) => {
    const query = new URLSearchParams();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    return request<{ checkins: Checkin[] }>(`/api/checkins?${query.toString()}`);
  },
  manualCheckin: () => request<{ checkin: Checkin }>('/api/checkins', { method: 'POST' }),
  stats: () => request<Stats>('/api/stats'),
  resetRecords: () =>
    request<{ ok: true }>('/api/reset/records', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    }),
  dashboard: () =>
    request<{ checkedIn: boolean; hasSession: boolean; sessionUpdatedAt: string | null }>('/api/dashboard'),
};

export type BankInput = Pick<Bank, 'name' | 'subject' | 'module' | 'description' | 'prefix' | 'accent' | 'icon'>;


export type BackupItem = {
  name: string;
  size: number;
  createdAt: string;
  reason: 'auto' | 'manual';
};

export type BackupStatus = {
  backups: BackupItem[];
  dataDir: string;
  keep: number;
  automatic: boolean;
};

export const backupApi = {
  list: () => request<BackupStatus>('/api/backups'),
  create: () => request<{ backup: BackupItem & { users: number; banks: number; questions: number; flashcardDecks?: number; flashcardCards?: number } }>('/api/backups', {
    method: 'POST',
  }),
  remove: (name: string) =>
    request<{ ok: true }>(`/api/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  restore: (name: string) =>
    request<{ ok: true; safetyBackup: string }>(`/api/backups/${encodeURIComponent(name)}/restore`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
};

export const bankApi = {
  list: () => request<{ banks: Bank[] }>('/api/banks'),
  create: (payload: BankInput) => request<{ bank: Bank }>('/api/banks', { method: 'POST', body: JSON.stringify(payload) }),
  get: (id: string) => request<{ bank: Bank; questions: Question[]; materials: Material[] }>(`/api/banks/${id}`),
  overview: (id: string) => request<BankOverview>(`/api/banks/${id}/overview`),
  update: (id: string, payload: Partial<BankInput>) =>
    request<{ bank: Bank }>(`/api/banks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  remove: (id: string) => request<{ ok: true }>(`/api/banks/${id}`, { method: 'DELETE' }),
  clear: (id: string) =>
    request<{ ok: true }>(`/api/banks/${id}/clear`, { method: 'POST', body: JSON.stringify({}) }),
  batchRemove: (ids: string[]) =>
    request<{ ok: true; count: number }>('/api/banks/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  batchClear: (ids: string[]) =>
    request<{ ok: true; count: number }>('/api/banks/batch-clear', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  resetProgress: (id: string) =>
    request<{ ok: true; clearedQuestions: number; clearedSession: boolean }>(`/api/banks/${id}/reset-progress`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  createQuestion: (bankId: string, payload: Partial<Question>) =>
    request<{ question: Question }>(`/api/banks/${bankId}/questions`, { method: 'POST', body: JSON.stringify(payload) }),
  updateQuestion: (id: string, payload: Partial<Question>) =>
    request<{ question: Question }>(`/api/questions/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  removeAttempt: (id: string) => request<{ ok: true }>(`/api/attempts/${id}`, { method: 'DELETE' }),
  updateMaterial: (id: string, payload: Partial<Pick<Material, 'title' | 'text' | 'images' | 'source' | 'tags'>>) =>
    request<{ material: Material }>(`/api/materials/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  removeQuestion: (id: string) => request<{ ok: true }>(`/api/questions/${id}`, { method: 'DELETE' }),
  reorderBanks: (ids: string[]) =>
    request<{ ok: true }>('/api/banks/reorder', { method: 'POST', body: JSON.stringify({ ids }) }),
  reorder: (bankId: string, ids: string[]) =>
    request<{ ok: true }>(`/api/banks/${bankId}/reorder`, { method: 'POST', body: JSON.stringify({ ids }) }),
};

export const countdownApi = {
  list: () => request<{ countdowns: ExamCountdown[] }>('/api/countdowns'),
  create: (payload: ExamCountdownInput) =>
    request<{ countdown: ExamCountdown }>('/api/countdowns', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id: string, payload: ExamCountdownInput) =>
    request<{ countdown: ExamCountdown }>(`/api/countdowns/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  remove: (id: string) => request<{ ok: true }>(`/api/countdowns/${id}`, { method: 'DELETE' }),
};

export type FlashcardFieldType = 'text' | 'longtext' | 'image' | 'audio' | 'formula' | 'number' | 'date';

export type FlashcardField = {
  key: string;
  label: string;
  type: FlashcardFieldType;
  required?: boolean;
  help?: string;
  default?: string | number | null;
};

export type FlashcardFieldRef = {
  field: string;
  display?: 'text' | 'audio' | 'image' | 'formula';
  prefix?: string;
  suffix?: string;
  separator?: string;
};

export type FlashcardCardTemplate = {
  id: string;
  name: string;
  enabled: boolean;
  front: FlashcardFieldRef[];
  back: FlashcardFieldRef[];
};

export type FlashcardTemplate = {
  id: string;
  name: string;
  fields: FlashcardField[];
  cardTemplates: FlashcardCardTemplate[];
  externalId: string;
  createdAt: string;
  updatedAt: string;
  deckCount?: number;
};

export type FlashcardDeckSettings = {
  newPerDay: number;
  maxReviewsPerDay: number;
  desiredRetention: number;
  maximumIntervalDays: number;
  newOrder: 'sequence' | 'random';
};

export type FlashcardDeckStats = {
  dueReviews: number;
  newAvailable: number;
  dueTotal: number;
  newTotal: number;
  totalCards: number;
  mastered: number;
  todayReviewed: number;
  noteCount: number;
  settings: FlashcardDeckSettings;
  retention7d: number;
};

export type FlashcardDeck = {
  id: string;
  name: string;
  description: string;
  templateId: string;
  settings: FlashcardDeckSettings;
  tags: string[];
  sourcePackId: string | null;
  externalId: string | null;
  createdAt: string;
  updatedAt: string;
  stats: FlashcardDeckStats | null;
};

export type FlashcardNote = {
  id: string;
  deckId: string;
  externalId: string;
  fields: Record<string, string | number | null>;
  tags: string[];
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  cardCount?: number;
  nextDue?: string | null;
};

export type FlashcardCard = {
  id: string;
  noteId: string;
  deckId: string;
  cardTemplateId: string;
  noteExternalId: string;
  fields: Record<string, string | number | null>;
  tags: string[];
  templateName: string;
  front: FlashcardFieldRef[];
  back: FlashcardFieldRef[];
  state: number;
  due: string | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  suspended: boolean;
};

export type FlashcardSession = {
  deck: FlashcardDeck;
  session: {
    deckId: string;
    position: number;
    total: number;
    queue: { index: number; status: 'done' | 'current' | 'pending' }[];
    startedAt: string;
    updatedAt: string;
    counts: { again: number; hard: number; good: number; easy: number };
  };
  currentCard: FlashcardCard | null;
};

export type FlashcardSummary = {
  deckCount: number;
  dueReviews: number;
  newAvailable: number;
  dueTotal: number;
  mastered: number;
  totalCards: number;
  todayReviewed: number;
  retention7d: number;
};

export type FlashcardGlobalStats = FlashcardSummary & {
  noteCount: number;
  streak: number;
  ratingCounts: { again: number; hard: number; good: number; easy: number };
};

export type FlashcardReviewResult = {
  completed: boolean;
  summary: {
    total: number;
    remembered: number;
    percent: number;
    counts: { again: number; hard: number; good: number; easy: number };
    durationSeconds: number;
  } | null;
  session: FlashcardSession | null;
};

export const flashcardApi = {
  templates: () => request<{ templates: FlashcardTemplate[] }>('/api/flashcards/templates'),
  createTemplate: (payload: Partial<FlashcardTemplate>) =>
    request<{ template: FlashcardTemplate }>('/api/flashcards/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTemplate: (id: string) =>
    request<{ template: FlashcardTemplate }>(`/api/flashcards/templates/${id}`),
  updateTemplate: (id: string, payload: Partial<FlashcardTemplate>) =>
    request<{ template: FlashcardTemplate }>(`/api/flashcards/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  removeTemplate: (id: string) =>
    request<{ ok: true }>(`/api/flashcards/templates/${id}`, { method: 'DELETE' }),
  decks: () =>
    request<{ decks: FlashcardDeck[]; summary: FlashcardSummary; upcoming: { date: string; label: string; count: number; isToday: boolean }[] }>(
      '/api/flashcards/decks',
    ),
  createDeck: (payload: {
    name: string;
    description?: string;
    templateId?: string;
    template?: Partial<FlashcardTemplate>;
    settings?: Partial<FlashcardDeckSettings>;
    tags?: string[];
  }) =>
    request<{ deck: FlashcardDeck; template: FlashcardTemplate }>('/api/flashcards/decks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getDeck: (id: string) =>
    request<{
      deck: FlashcardDeck;
      template: FlashcardTemplate;
      notes: FlashcardNote[];
      upcoming: { date: string; label: string; count: number; isToday: boolean }[];
      recent: { date: string; label: string; count: number; retention: number }[];
      sessionActive: boolean;
    }>(`/api/flashcards/decks/${id}`),
  updateDeck: (
    id: string,
    payload: Partial<Pick<FlashcardDeck, 'name' | 'description' | 'settings' | 'tags'>>,
  ) =>
    request<{ deck: FlashcardDeck; template: FlashcardTemplate }>(`/api/flashcards/decks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  removeDeck: (id: string) => request<{ ok: true }>(`/api/flashcards/decks/${id}`, { method: 'DELETE' }),
  notes: (deckId: string, limit = 200, offset = 0) =>
    request<{ notes: FlashcardNote[] }>(
      `/api/flashcards/decks/${deckId}/notes?limit=${limit}&offset=${offset}`,
    ),
  createNote: (deckId: string, payload: { fields: Record<string, string | number | null>; tags?: string[]; externalId?: string }) =>
    request<{ note: FlashcardNote; deck: { deck: FlashcardDeck; template: FlashcardTemplate } }>(
      `/api/flashcards/decks/${deckId}/notes`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateNote: (id: string, payload: { fields: Record<string, string | number | null>; tags?: string[] }) =>
    request<{ note: FlashcardNote }>(`/api/flashcards/notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  removeNote: (id: string) => request<{ ok: true }>(`/api/flashcards/notes/${id}`, { method: 'DELETE' }),
  stats: (deckId: string) => request<{ stats: FlashcardDeckStats }>(`/api/flashcards/decks/${deckId}/stats`),
  globalStats: () => request<{ stats: FlashcardGlobalStats }>('/api/flashcards/stats'),
  currentSession: (deckId: string) =>
    request<{ session: FlashcardSession | null }>(`/api/flashcards/decks/${deckId}/session`),
  startSession: (deckId: string) =>
    request<{ empty: boolean; session: FlashcardSession | null }>(`/api/flashcards/decks/${deckId}/session`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  resetSession: (deckId: string) =>
    request<{ ok: true }>(`/api/flashcards/decks/${deckId}/session`, { method: 'DELETE' }),
  review: (deckId: string, payload: { cardId: string; rating: 1 | 2 | 3 | 4; durationMs?: number }) =>
    request<FlashcardReviewResult>(`/api/flashcards/decks/${deckId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  undo: (deckId: string) =>
    request<{ session: FlashcardSession }>(`/api/flashcards/decks/${deckId}/undo`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  uploadAssets: (deckId: string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('files', file);
    return request<{ assets: { filename: string; mime: string; size: number; url: string }[] }>(
      `/api/flashcards/decks/${deckId}/assets`,
      { method: 'POST', body: form },
    );
  },
  importFile: (file: File, name?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (name) form.append('name', name);
    return request<{ ok: true; summary: { decks: number; notes: number; cards: number; updatedDecks: number } }>(
      '/api/flashcards/import',
      { method: 'POST', body: form },
    );
  },
  exportDeck: (deckId: string, includeProgress = false) =>
    requestBlob(`/api/flashcards/decks/${deckId}/export?includeProgress=${includeProgress ? '1' : '0'}`),
};
