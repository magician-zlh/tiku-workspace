import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  backupApi,
  bankApi,
  countdownApi,
  practiceApi,
  settingsApi,
  type Bank,
  type BackupStatus,
  type DailyPlanTask,
  type ExamCountdown,
  type PracticeScope,
  type QuizMode,
  type QuizSessionData,
  type Role,
  type Stats,
  type User,
  type UserSettings,
} from './api';
import { Icon } from './Icon';
import { ErrorBar } from './components/ErrorBar';
import { Modal } from './components/Modal';
import {
  COUNTDOWN_COLORS,
  DEFAULT_COUNTDOWN_COLOR,
  countdownState,
  countdownValueText,
  formatCountdownDate,
  localDateValue,
  sortByExamDate,
} from './countdown';
import { Hall } from './pages/Hall';
import { Manage } from './pages/Manage';
import { BankEditor } from './pages/BankEditor';
import { BankDetail, type SetupTab } from './pages/BankDetail';
import { CurrentBank } from './pages/CurrentBank';
import { ExamPage, type ExamSelection } from './pages/ExamPage';
import { Quiz } from './pages/Quiz';
import { ReviewList } from './pages/ReviewList';
import { StatsPage } from './pages/StatsPage';
import { Flashcards } from './pages/Flashcards';

type Screen = 'loading' | 'setup' | 'login' | 'app';

export default function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [fatal, setFatal] = useState('');

  useEffect(() => {
    void bootstrap();
    const onExpired = () => {
      setUser(null);
      setScreen('login');
      setFatal('登录状态已失效，请重新登录');
    };
    window.addEventListener('app-auth-expired', onExpired);
    return () => window.removeEventListener('app-auth-expired', onExpired);
  }, []);

  async function bootstrap() {
    try {
      const status = await api.setupStatus();
      if (status.needsSetup) {
        setScreen('setup');
        return;
      }
      try {
        const result = await api.me();
        setUser(result.user);
        setScreen('app');
      } catch {
        setScreen('login');
      }
    } catch (error) {
      setFatal(error instanceof Error ? error.message : '无法连接本地服务');
      setScreen('login');
    }
  }

  if (screen === 'loading') {
    return (
      <div className="boot">
        <img className="brand-mark boot-brand-mark" src="/brand-mark.svg" alt="通用刷题" />
        <p>正在连接本地题库服务…</p>
      </div>
    );
  }

  if (screen === 'setup') {
    return (
      <AuthLayout
        eyebrow="首次启动"
        title="创建管理员账号"
        subtitle="账号与题库数据只保存在本机。创建后即可进入正式版。"
      >
        <SetupForm
          onDone={(nextUser) => {
            setFatal('');
            setUser(nextUser);
            setScreen('app');
          }}
        />
        <ErrorBar message={fatal} onClose={() => setFatal('')} />
      </AuthLayout>
    );
  }

  if (screen === 'login') {
    return (
      <AuthLayout eyebrow="通用刷题" title="登录本地工作台" subtitle="使用本机账号继续；数据不会上传到网络。">
        <LoginForm
          onDone={(nextUser) => {
            setFatal('');
            setUser(nextUser);
            setScreen('app');
          }}
        />
        <ErrorBar message={fatal} onClose={() => setFatal('')} />
      </AuthLayout>
    );
  }

  if (!user) return null;
  return (
    <AppShell
      user={user}
      onLogout={async () => {
        await api.logout().catch(() => undefined);
        setUser(null);
        setScreen('login');
      }}
    />
  );
}

function AuthLayout({
  eyebrow,
  title,
  subtitle,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-page">
      <div className="auth-brand">
        <img className="brand-mark auth-brand-mark" src="/brand-mark.svg" alt="通用刷题" />
        <div>
          <strong>通用刷题</strong>
          <span>题库系统</span>
        </div>
      </div>
      <div className="auth-card">
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p className="auth-sub">{subtitle}</p>
        {children}
      </div>
      <div className="auth-foot">本地优先 · 数据可备份 · Schema v2</div>
    </div>
  );
}

function SetupForm({ onDone }: { onDone: (user: User) => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.setupAdmin({ username, displayName, password });
      onDone(result.user);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <label>
        <span>用户名</span>
        <input
          autoFocus
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          placeholder="例如：owner"
          autoComplete="username"
        />
      </label>
      <label>
        <span>显示名称</span>
        <input
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          placeholder="例如：我的学习空间"
        />
      </label>
      <label>
        <span>密码</span>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="至少 8 位"
          autoComplete="new-password"
        />
      </label>
      <label>
        <span>确认密码</span>
        <input
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          placeholder="再次输入"
          autoComplete="new-password"
        />
      </label>
      <ErrorBar message={error} onClose={() => setError('')} />
      <button className="primary" disabled={busy}>
        {busy ? '正在创建…' : '创建管理员并进入'}
      </button>
      <p className="form-hint">密码只保存在本机数据库，使用加盐哈希存储。</p>
    </form>
  );
}

function LoginForm({ onDone }: { onDone: (user: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.login({ username, password });
      onDone(result.user);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '登录失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={submit}>
      <label>
        <span>用户名</span>
        <input
          autoFocus
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
        />
      </label>
      <label>
        <span>密码</span>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
        />
      </label>
      <ErrorBar message={error} onClose={() => setError('')} />
      <button className="primary" disabled={busy}>
        {busy ? '正在登录…' : '登录'}
      </button>
    </form>
  );
}

type PageKey =
  | 'hall'
  | 'bank'
  | 'setup'
  | 'exam'
  | 'quiz'
  | 'flashcards'
  | 'wrong'
  | 'favorites'
  | 'stats'
  | 'manage'
  | 'editor'
  | 'account'
  | 'settings';

const PAGE_TITLES: Record<PageKey, string> = {
  hall: '题库大厅',
  bank: '当前题库',
  setup: '练习设置',
  exam: '模拟考试',
  quiz: '答题',
  flashcards: '闪卡背诵',
  wrong: '错题本',
  favorites: '收藏夹',
  stats: '学习统计',
  manage: '题库管理',
  editor: '题目编辑',
  account: '账号管理',
  settings: '系统设置',
};

const FIXED_INTERFACE_FONTS = {
  sidebar: 14,
  pageTitle: 19,
  pageSubtitle: 13,
  sectionTitle: 15,
  button: 12,
  ui: 16,
} as const;

const DEFAULT_SETTINGS: Required<
  Pick<
    UserSettings,
    | 'fontFamily'
    | 'theme'
    | 'dailyPlan'
    | 'dailyGoal'
    | 'dailyMinutes'
    | 'sidebarCollapsed'
    | 'sidebarFontSize'
    | 'titleFontSize'
    | 'passageFontSize'
    | 'optionFontSize'
    | 'uiFontSize'
    | 'pageTitleFontSize'
    | 'pageSubtitleFontSize'
    | 'sectionTitleFontSize'
    | 'buttonFontSize'
    | 'passageLineHeight'
    | 'optionLineHeight'
    | 'analysisLineHeight'
    | 'answerLineHeight'
    | 'uiLineHeight'
    | 'lineHeight'
    | 'countdownIncludeExamDay'
  >
> = {
  fontFamily: 'LXGW WenKai',
  theme: 'light',
  dailyPlan: [],
  dailyGoal: 20,
  dailyMinutes: 60,
  sidebarCollapsed: false,
  sidebarFontSize: FIXED_INTERFACE_FONTS.sidebar,
  titleFontSize: 22,
  passageFontSize: 15,
  optionFontSize: 12,
  uiFontSize: FIXED_INTERFACE_FONTS.ui,
  pageTitleFontSize: FIXED_INTERFACE_FONTS.pageTitle,
  pageSubtitleFontSize: FIXED_INTERFACE_FONTS.pageSubtitle,
  sectionTitleFontSize: FIXED_INTERFACE_FONTS.sectionTitle,
  buttonFontSize: FIXED_INTERFACE_FONTS.button,
  passageLineHeight: 1.9,
  optionLineHeight: 1.7,
  analysisLineHeight: 1.8,
  answerLineHeight: 1.8,
  uiLineHeight: 1.7,
  lineHeight: 1.9,
  countdownIncludeExamDay: false,
};

function AppShell({ user, onLogout }: { user: User; onLogout: () => Promise<void> }) {
  const [page, setPage] = useState<PageKey>('hall');
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [countdowns, setCountdowns] = useState<ExamCountdown[]>([]);
  const [settingsFocus, setSettingsFocus] = useState<'countdowns' | null>(null);
  const [savedSession, setSavedSession] = useState<QuizSessionData | null>(null);
  const [activeSession, setActiveSession] = useState<QuizSessionData | null>(null);
  const [quizReturnPage, setQuizReturnPage] = useState<PageKey>('hall');
  const [selectedBankId, setSelectedBankId] = useState<string | null>(null);
  const [setupTab, setSetupTab] = useState<SetupTab>('sequence');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [flashcardsKey, setFlashcardsKey] = useState(0);

  useEffect(() => {
    void refreshAll();
    void settingsApi
      .get()
      .then((result) => setSettings({ ...DEFAULT_SETTINGS, ...(result.settings || {}) }))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const family = (settings.fontFamily || DEFAULT_SETTINGS.fontFamily).replace(/["\\]/g, '');
    root.style.setProperty(
      '--font-sans',
      `"${family}", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`,
    );
    root.style.setProperty('--font-serif', `"${family}", "Songti SC", "STSong", serif`);
    const { sidebar, pageTitle, pageSubtitle, sectionTitle, button, ui } = FIXED_INTERFACE_FONTS;
    const title = Math.min(48, Math.max(10, settings.titleFontSize || 22));
    const passage = Math.min(36, Math.max(12, settings.passageFontSize || 15));
    const option = Math.min(32, Math.max(10, settings.optionFontSize || 12));
    const uiScale = ui / 12;
    const legacyLineHeight = Math.min(2.6, Math.max(1.2, settings.lineHeight || 1.9));
    const clampLineHeight = (value: number | undefined, fallback: number) =>
      Math.min(2.6, Math.max(1.2, value ?? fallback));
    const passageLineHeight = clampLineHeight(settings.passageLineHeight, legacyLineHeight);
    const optionLineHeight = clampLineHeight(settings.optionLineHeight, legacyLineHeight);
    const analysisLineHeight = clampLineHeight(settings.analysisLineHeight, legacyLineHeight);
    const answerLineHeight = clampLineHeight(settings.answerLineHeight, legacyLineHeight);
    const uiLineHeight = clampLineHeight(settings.uiLineHeight, 1.7);
    root.style.setProperty('--page-title-font-size', `${pageTitle}px`);
    root.style.setProperty('--page-subtitle-font-size', `${pageSubtitle}px`);
    root.style.setProperty('--section-title-font-size', `${sectionTitle}px`);
    root.style.setProperty('--button-font-size', `${button}px`);
    root.style.setProperty('--passage-line-height', String(passageLineHeight));
    root.style.setProperty('--option-line-height', String(optionLineHeight));
    root.style.setProperty('--analysis-line-height', String(analysisLineHeight));
    root.style.setProperty('--answer-line-height', String(answerLineHeight));
    root.style.setProperty('--ui-line-height', String(uiLineHeight));
    root.style.setProperty('--sidebar-font-size', `${sidebar}px`);
    root.style.setProperty('--title-font-size', `${title}px`);
    root.style.setProperty('--passage-font-size', `${passage}px`);
    root.style.setProperty('--option-font-size', `${option}px`);
    root.style.setProperty('--ui-scale', String(uiScale));
    root.style.setProperty('--reading-scale', '1');
  }, [
    settings.fontFamily,
    settings.titleFontSize,
    settings.passageFontSize,
    settings.optionFontSize,
    settings.passageLineHeight,
    settings.optionLineHeight,
    settings.analysisLineHeight,
    settings.answerLineHeight,
    settings.uiLineHeight,
    settings.lineHeight,
  ]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      setSystemPrefersDark(media.matches);
      const effective = settings.theme === 'system' ? (media.matches ? 'dark' : 'light') : settings.theme || 'light';
      document.documentElement.dataset.theme = effective;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  async function saveSettings(patch: Partial<UserSettings>) {
    const next = { ...DEFAULT_SETTINGS, ...settings, ...patch };
    setSettings(next);
    try {
      await settingsApi.save(next);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存设置失败');
      throw nextError;
    }
  }

  async function refreshAll() {
    setLoading(true);
    setError('');
    try {
      const [bankResult, statsResult, sessionResult, countdownResult] = await Promise.all([
        bankApi.list(),
        practiceApi.stats(),
        practiceApi.getSession(),
        countdownApi.list(),
      ]);
      setBanks(bankResult.banks);
      setStats(statsResult);
      setSavedSession(sessionResult.session);
      setCountdowns(countdownResult.countdowns);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '读取学习数据失败');
    } finally {
      setLoading(false);
    }
  }

  async function refreshCountdowns() {
    const result = await countdownApi.list();
    setCountdowns(result.countdowns);
  }

  function openCountdownSettings() {
    setSettingsFocus('countdowns');
    setPage('settings');
  }

  async function reorderBanks(next: Bank[]) {
    const previous = banks;
    setBanks(next);
    try {
      await bankApi.reorderBanks(next.map((bank) => bank.id));
    } catch (nextError) {
      setBanks(previous);
      setError(nextError instanceof Error ? nextError.message : '保存题库顺序失败');
      throw nextError;
    }
  }

  function openBank(id: string) {
    setSelectedBankId(id);
    setPage('bank');
  }

  function openCurrentBank() {
    const target = banks.find((bank) => bank.id === selectedBankId) || banks[0];
    if (!target) {
      navigate('hall');
      return;
    }
    setSelectedBankId(target.id);
    navigate('bank');
  }

  function openEditor(id: string) {
    setSelectedBankId(id);
    setPage('editor');
  }

  async function startQuiz(options: {
    bankId: string;
    bankName: string;
    scope: PracticeScope;
    mode: QuizMode;
    limit: number;
    returnPage: PageKey;
    order?: 'random' | 'sequence';
    filters?: {
      chapter?: string;
      section?: string;
      type?: string;
      format?: string;
      difficulty?: string;
      materialOnly?: boolean;
      excludeToday?: boolean;
      excludeDone?: boolean;
    };
    timeLimitSeconds?: number | null;
    questionIds?: string[];
  }) {
    const requestedIds = (options.questionIds || []).filter(Boolean).slice(0, 500);
    let questions;
    if (requestedIds.length) {
      const result = await practiceApi.questions({
        ids: requestedIds,
        limit: 500,
        order: 'sequence',
      });
      const byId = new Map(result.questions.map((question) => [question.id, question]));
      questions = requestedIds
        .map((id) => byId.get(id))
        .filter((question): question is NonNullable<typeof question> => Boolean(question));
    } else {
      const result = await practiceApi.questions({
        bankId: options.bankId || undefined,
        scope: options.scope,
        limit: Math.min(options.limit, 200),
        order: options.order || 'random',
        filters: options.filters,
      });
      questions = result.questions;
    }
    if (!questions.length) {
      throw new Error(options.scope === 'wrong' ? '错题本中没有可练习的题目' : options.scope === 'favorites' ? '收藏夹中没有可练习的题目' : '这个题库还没有题目');
    }
    const session: QuizSessionData = {
      version: 1,
      id: window.crypto.randomUUID(),
      bankId: options.bankId,
      bankName: options.bankName,
      scope: options.scope,
      mode: options.mode,
      ids: questions.map((question) => question.id),
      index: 0,
      answers: {},
      submitted: {},
      results: {},
      startedAt: new Date().toISOString(),
      elapsedSeconds: 0,
      timeLimitSeconds: options.timeLimitSeconds || null,
    };
    await practiceApi.saveSession(session);
    setSavedSession(session);
    setActiveSession(session);
    setQuizReturnPage(options.returnPage);
    setPage('quiz');
  }

  async function startCrossBankExam(selections: ExamSelection[], minutes: number) {
    const picked = selections.filter((item) => item.count > 0);
    if (!picked.length) throw new Error('请先勾选题库并填写题量');
    const groups = await Promise.all(
      picked.map(async (item) => {
        const result = await practiceApi.questions({
          bankId: item.bankId,
          scope: 'bank',
          limit: Math.min(200, Math.max(0, item.count)),
          order: 'random',
        });
        return result.questions;
      }),
    );
    const questions = groups.flat();
    if (!questions.length) throw new Error('所选题库中没有可考试的题目');
    const session: QuizSessionData = {
      version: 1,
      id: window.crypto.randomUUID(),
      bankId: '',
      bankName: `模拟考试 · ${picked.length} 个题库综合卷`,
      scope: 'custom',
      mode: 'exam',
      ids: questions.map((question) => question.id),
      index: 0,
      answers: {},
      submitted: {},
      results: {},
      startedAt: new Date().toISOString(),
      elapsedSeconds: 0,
      timeLimitSeconds: Math.min(300, Math.max(10, minutes)) * 60,
    };
    await practiceApi.saveSession(session);
    setSavedSession(session);
    setActiveSession(session);
    setQuizReturnPage('exam');
    setPage('quiz');
  }

  async function startPlanQuiz(tasks: DailyPlanTask[]) {
    const picked = tasks.filter((task) => task.count > 0);
    if (!picked.length) throw new Error('今日计划已完成');
    const groups = await Promise.all(
      picked.map(async (task) => {
        const result = await practiceApi.questions({
          bankId: task.bankId,
          scope: 'bank',
          limit: Math.min(200, Math.max(0, task.count)),
          order: 'sequence',
          filters: { excludeToday: true },
        });
        return result.questions;
      }),
    );
    const questions = groups.flat();
    if (!questions.length) throw new Error('计划中的题库没有可练习的题目');
    const session: QuizSessionData = {
      version: 1,
      id: window.crypto.randomUUID(),
      bankId: '',
      bankName: `今日安排 · ${picked.length} 个题库`,
      scope: 'plan',
      mode: 'practice',
      ids: questions.map((question) => question.id),
      index: 0,
      answers: {},
      submitted: {},
      results: {},
      startedAt: new Date().toISOString(),
      elapsedSeconds: 0,
      timeLimitSeconds: null,
    };
    await practiceApi.saveSession(session);
    setSavedSession(session);
    setActiveSession(session);
    setQuizReturnPage('hall');
    setPage('quiz');
  }

  async function continueQuiz(returnPage: PageKey) {
    try {
      const current = savedSession || (await practiceApi.getSession()).session;
      if (!current) {
        setError('没有可继续的答题');
        return;
      }
      setActiveSession(current);
      setQuizReturnPage(returnPage);
      setPage('quiz');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法恢复答题进度');
    }
  }

  function exitQuiz() {
    setActiveSession(null);
    setPage(quizReturnPage || 'hall');
    void refreshAll();
  }

  async function manualCheckin() {
    await practiceApi.manualCheckin();
    await refreshAll();
  }

  function navigate(next: PageKey) {
    setSettingsFocus(null);
    if (page === 'quiz' && activeSession) {
      setActiveSession(null);
      setPage(next);
      window.setTimeout(() => void refreshAll(), 700);
      return;
    }
    setPage(next);
  }

  async function startReview(scope: PracticeScope, limit: number) {
    await startQuiz({
      bankId: '',
      bankName: scope === 'wrong' ? '错题本' : '收藏夹',
      scope,
      mode: 'practice',
      limit,
      returnPage: scope === 'wrong' ? 'wrong' : 'favorites',
      order: 'random',
    });
  }

  const setupBank =
    banks.find((bank) => bank.id === selectedBankId)
    || banks.find((bank) => bank.questionCount > 0)
    || banks[0]
    || null;
  const setupBankStat = stats?.bankProgress.find((bank) => bank.bankId === setupBank?.id);

  const navSections: {
    label: string;
    items: { key: PageKey; label: string; icon: string; adminOnly?: boolean; badge?: 'wrong' | 'favorites' }[];
  }[] = [
    {
      label: '学习',
      items: [
        { key: 'hall', label: '题库大厅', icon: 'hall' },
        { key: 'bank', label: '当前题库', icon: 'book' },
        { key: 'setup', label: '开始练习', icon: 'play' },
        { key: 'flashcards', label: '闪卡背诵', icon: 'cards' },
        { key: 'exam', label: '模拟考试', icon: 'timer' },
      ],
    },
    {
      label: '复习',
      items: [
        { key: 'wrong', label: '错题本', icon: 'xCircle', badge: 'wrong' },
        { key: 'favorites', label: '收藏夹', icon: 'star', badge: 'favorites' },
      ],
    },
    {
      label: '数据',
      items: [
        { key: 'stats', label: '学习统计', icon: 'chart' },
        { key: 'manage', label: '题库管理', icon: 'sliders' },
        { key: 'account', label: '账号管理', icon: 'users', adminOnly: true },
        { key: 'settings', label: '系统设置', icon: 'settings' },
      ],
    },
  ];
  const wrongCount = stats?.totals.wrong || 0;
  const favoriteCount = stats?.totals.favorites || 0;
  const planProgress = (settings.dailyPlan || []).flatMap((task) => {
    const bank = banks.find((item) => item.id === task.bankId);
    if (!bank) return [];
    const progress = stats?.bankProgress.find((item) => item.bankId === task.bankId);
    const target = Math.max(1, task.count);
    const done = Math.min(target, progress?.todayDoneCount || 0);
    return [{ target, done, remaining: Math.max(0, target - done) }];
  });
  const planTarget = planProgress.reduce((sum, item) => sum + item.target, 0);
  const planDone = planProgress.reduce((sum, item) => sum + item.done, 0);
  const planRemaining = planProgress.reduce((sum, item) => sum + item.remaining, 0);
  const planPercent = planTarget ? Math.min(100, Math.round((planDone / planTarget) * 100)) : 0;

  const activeNav =
    page === 'quiz'
      ? ['bank', 'setup', 'exam', 'wrong', 'favorites'].includes(quizReturnPage)
        ? quizReturnPage
        : 'hall'
      : page === 'editor'
        ? 'manage'
        : page;
  const activeTheme =
    settings.theme === 'system' ? (systemPrefersDark ? 'dark' : 'light') : settings.theme || 'light';

  function toggleTheme() {
    void saveSettings({ theme: activeTheme === 'dark' ? 'light' : 'dark' }).catch(() => undefined);
  }

  async function checkDesktopUpdate() {
    if (!window.tikuDesktop || checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      await window.tikuDesktop.checkForUpdates();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '检查更新失败');
    } finally {
      setCheckingUpdate(false);
    }
  }

  return (
    <div className={`app-shell ${settings.sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="side-brand">
          <button
            type="button"
            className="side-seal-button"
            onClick={() => {
              if (window.matchMedia('(max-width: 900px)').matches) {
                navigate('hall');
                return;
              }
              void saveSettings({ sidebarCollapsed: !settings.sidebarCollapsed });
            }}
            title={settings.sidebarCollapsed ? '展开侧边栏' : '收窄侧边栏'}
            aria-label={settings.sidebarCollapsed ? '展开侧边栏' : '收窄侧边栏'}
          >
            <img className="brand-mark side-brand-mark" src="/brand-mark.svg" alt="通用刷题" />
          </button>
          <button type="button" className="side-brand-text" onClick={() => navigate('hall')}>
            <strong>通用刷题</strong>
            <small>题库系统</small>
          </button>
          <button
            type="button"
            className="side-collapse-toggle"
            onClick={() => void saveSettings({ sidebarCollapsed: true })}
            title="收窄侧边栏"
            aria-label="收窄侧边栏"
          >
            <Icon name="chevronLeft" className="sm" />
          </button>
        </div>
        <nav className="side-nav">
          {navSections.map((section) => (
            <div className="nav-section" key={section.label}>
              <div className="nav-section-label">{section.label}</div>
              {section.items
                .filter((item) => !item.adminOnly || user.role === 'admin')
                .map((item) => {
                  const badgeCount = item.badge === 'wrong'
                    ? wrongCount
                    : item.badge === 'favorites'
                      ? favoriteCount
                      : 0;
                  return (
                    <button
                      key={item.key}
                      className={`nav-item ${activeNav === item.key ? 'active' : ''}`}
                      onClick={() => {
                        if (item.key === 'bank') openCurrentBank();
                        else {
                          if (item.key === 'setup') setSetupTab('sequence');
                          if (item.key === 'flashcards' && page === 'flashcards') setFlashcardsKey((value) => value + 1);
                          navigate(item.key);
                        }
                      }}
                      title={item.label}
                    >
                      <Icon name={item.icon} />
                      <span>{item.label}</span>
                      {badgeCount > 0 ? <b className="nav-count">{badgeCount}</b> : null}
                    </button>
                  );
                })}
            </div>
          ))}
        </nav>
        <div className="side-goal">
          <div className="side-goal-head">
            <span>今日安排</span>
            <b>{planTarget ? `${planDone} / ${planTarget}` : '未设置'}</b>
          </div>
          <div className="side-goal-bar">
            <i style={{ width: `${planPercent}%` }} />
          </div>
          <small>
            {planTarget
              ? `${planRemaining ? `还差 ${planRemaining} 题` : '今日计划已完成'} · 连续 ${stats?.streak || 0} 天`
              : '前往题库大厅设置每日任务'}
          </small>
        </div>
      </aside>

      <div className="workspace">
        <header className="workspace-top">
          <div className="crumb">{PAGE_TITLES[page]}</div>
          <div className="workspace-user">
            <button
              type="button"
              className="workspace-theme-toggle"
              onClick={toggleTheme}
              title={activeTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
              aria-label={activeTheme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            >
              <Icon name={activeTheme === 'dark' ? 'moon' : 'sun'} />
            </button>
            <span className="role-dot" data-role={user.role} />
            <span>{user.displayName}</span>
            {window.tikuDesktop ? (
              <button
                type="button"
                className={`ghost small topbar-update ${checkingUpdate ? 'busy' : ''}`.trim()}
                onClick={() => void checkDesktopUpdate()}
                disabled={checkingUpdate}
                title="检查桌面端更新"
                aria-label="检查更新"
              >
                <Icon name="refresh" className="sm" />
                <span>{checkingUpdate ? '检查中…' : '检查更新'}</span>
              </button>
            ) : null}
            <button className="ghost small" onClick={() => void onLogout()}>
              <Icon name="logout" className="sm" />
              退出
            </button>
          </div>
        </header>
        <main className="workspace-main">
          <ErrorBar message={error} onClose={() => setError('')} />
          <div className="page-transition" key={page}>
          {page === 'hall' ? (
            <Hall
              banks={banks}
              stats={stats}
              loading={loading}
              savedSession={savedSession}
              onOpenBank={openBank}
              onManage={() => setPage('manage')}
              onCheckin={manualCheckin}
              onContinue={() => void continueQuiz('hall')}
              onOpenWrong={() => setPage('wrong')}
              onOpenFavorites={() => setPage('favorites')}
              countdowns={countdowns}
              countdownIncludeExamDay={Boolean(settings.countdownIncludeExamDay)}
              onOpenCountdownSettings={openCountdownSettings}
              onReorderBanks={reorderBanks}
              dailyPlan={settings.dailyPlan || []}
              onSavePlan={(plan) => saveSettings({ dailyPlan: plan })}
              onStartPlan={startPlanQuiz}
              onRefresh={refreshAll}
            />
          ) : null}
          {page === 'bank' ? (
            selectedBankId ? (
              <CurrentBank
                bankId={selectedBankId}
                onSwitch={() => setPage('hall')}
                onOpenSetup={(mode) => {
                  setSetupTab(mode);
                  setPage('setup');
                }}
                onOpenExam={() => setPage('exam')}
                onOpenStats={() => setPage('stats')}
                onRefresh={refreshAll}
              />
            ) : (
              <div className="empty-panel">
                <div className="empty-icon">
                  <Icon name="book" />
                </div>
                <h2>还没有题库</h2>
                <p>先在题库大厅选择或导入一个题库。</p>
                <button className="primary" onClick={() => setPage('hall')}>返回题库大厅</button>
              </div>
            )
          ) : null}
          {page === 'setup' ? (
            setupBank ? (
              <BankDetail
                bankId={setupBank.id}
                banks={banks}
                bankStat={setupBankStat}
                initialTab={setupTab}
                savedSession={savedSession}
                onBack={() => {
                  setSelectedBankId(setupBank.id);
                  setPage('bank');
                }}
                onEdit={() => openEditor(setupBank.id)}
                onResume={() => void continueQuiz('setup')}
                onSelectBank={(id) => setSelectedBankId(id)}
                onOpenExam={() => setPage('exam')}
                onStart={(options) =>
                  startQuiz({
                    bankId: options.scope === 'wrong' ? '' : setupBank.id,
                    bankName: options.scope === 'wrong' ? '错题本' : setupBank.name,
                    scope: options.scope,
                    mode: options.mode,
                    limit: options.limit,
                    order: options.order,
                    filters: options.filters,
                    timeLimitSeconds: options.timeLimitSeconds,
                    questionIds: options.questionIds,
                    returnPage: 'setup',
                  })
                }
              />
            ) : (
              <div className="empty-panel">
                <div className="empty-icon">
                  <Icon name="book" />
                </div>
                <h2>还没有题库</h2>
                <p>先导入或新建题库，才能开始练习。</p>
                <button className="primary" onClick={() => setPage('manage')}>去题库管理</button>
              </div>
            )
          ) : null}
          {page === 'exam' ? (
            <ExamPage
              banks={banks}
              onBack={() => setPage('hall')}
              onManage={() => setPage('manage')}
              onStart={startCrossBankExam}
            />
          ) : null}
          {page === 'quiz' && activeSession ? (
            <Quiz
              key={activeSession.id}
              initialSession={activeSession}
              onExit={exitQuiz}
              onRefresh={refreshAll}
            />
          ) : null}
          {page === 'flashcards' ? <Flashcards key={flashcardsKey} /> : null}
          {page === 'wrong' ? <ReviewList kind="wrong" onStart={startReview} /> : null}
          {page === 'favorites' ? <ReviewList kind="favorites" onStart={startReview} /> : null}
          {page === 'stats' ? (
            <StatsPage
              stats={stats}
              onCheckin={manualCheckin}
              onOpenBank={openBank}
            />
          ) : null}
          {page === 'manage' ? (
            <Manage
              banks={banks}
              onRefresh={refreshAll}
              onOpenEditor={openEditor}
              onReorderBanks={reorderBanks}
            />
          ) : null}
          {page === 'editor' && selectedBankId ? (
            <BankEditor
              bankId={selectedBankId}
              onBack={() => {
                setPage('manage');
                void refreshAll();
              }}
              onBanksChanged={refreshAll}
            />
          ) : null}
          {page === 'account' && user.role === 'admin' ? <AdminUsers currentUser={user} /> : null}
          {page === 'settings' ? (
            <SettingsPage
              user={user}
              settings={settings}
              onSave={saveSettings}
              onGoalChanged={refreshAll}
              onRecordsCleared={refreshAll}
              countdowns={countdowns}
              focusSection={settingsFocus}
              onCountdownsChanged={refreshCountdowns}
            />
          ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

const COMMON_FONTS = [
  'LXGW WenKai',
  'PingFang SC',
  'Hiragino Sans GB',
  'Songti SC',
  'STSong',
  'KaiTi',
  'FangSong',
  'Microsoft YaHei',
  'Noto Sans SC',
  'Noto Serif SC',
  'Arial',
  'Helvetica',
];

const LINE_HEIGHT_OPTIONS = [
  ['passage', '材料 / 题干'],
  ['option', '选项'],
  ['analysis', '解析 / 参考答案'],
  ['answer', '作答 / 笔记'],
  ['ui', '系统界面'],
] as const;
type LineHeightKey = (typeof LINE_HEIGHT_OPTIONS)[number][0];
type LineHeights = Record<LineHeightKey, number>;
type CountdownFormState = {
  name: string;
  examDate: string;
  note: string;
  color: string;
  includeExamDay: 'inherit' | 'include' | 'exclude';
};

function emptyCountdownForm(): CountdownFormState {
  return {
    name: '',
    examDate: '',
    note: '',
    color: DEFAULT_COUNTDOWN_COLOR,
    includeExamDay: 'inherit',
  };
}

function resolveLineHeights(settings: UserSettings): LineHeights {
  const legacy = settings.lineHeight || DEFAULT_SETTINGS.lineHeight;
  return {
    passage: settings.passageLineHeight ?? legacy,
    option: settings.optionLineHeight ?? legacy,
    analysis: settings.analysisLineHeight ?? legacy,
    answer: settings.answerLineHeight ?? legacy,
    ui: settings.uiLineHeight ?? DEFAULT_SETTINGS.uiLineHeight,
  };
}

function SettingsPage({
  user,
  settings,
  onSave,
  onGoalChanged,
  onRecordsCleared,
  countdowns,
  focusSection,
  onCountdownsChanged,
}: {
  user: User;
  settings: UserSettings;
  onSave: (patch: Partial<UserSettings>) => Promise<void>;
  onGoalChanged: () => Promise<void>;
  onRecordsCleared: () => Promise<void>;
  countdowns: ExamCountdown[];
  focusSection: 'countdowns' | null;
  onCountdownsChanged: () => Promise<void>;
}) {
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [countdownForm, setCountdownForm] = useState<CountdownFormState>(emptyCountdownForm);
  const [editingCountdown, setEditingCountdown] = useState<ExamCountdown | null>(null);
  const [countdownBusy, setCountdownBusy] = useState(false);
  const [countdownError, setCountdownError] = useState('');
  const [countdownNotice, setCountdownNotice] = useState('');
  const [pastCountdownsOpen, setPastCountdownsOpen] = useState(false);
  const countdownSectionRef = useRef<HTMLDivElement | null>(null);
  const [fontSizes, setFontSizes] = useState({
    title: settings.titleFontSize || 22,
    passage: settings.passageFontSize || 15,
    option: settings.optionFontSize || 12,
  });
  const [fontFamily, setFontFamily] = useState(settings.fontFamily || 'LXGW WenKai');
  const [lineHeights, setLineHeights] = useState<LineHeights>(() => resolveLineHeights(settings));
  const [theme, setTheme] = useState<UserSettings['theme']>(settings.theme || 'light');
  const [dailyGoal, setDailyGoal] = useState(String(settings.dailyGoal || 20));
  const [dailyMinutes, setDailyMinutes] = useState(String(settings.dailyMinutes || 60));
  const [fontSearch, setFontSearch] = useState('');
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [fontBusy, setFontBusy] = useState(false);
  const [fontNotice, setFontNotice] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetText, setResetText] = useState('');
  const [resetError, setResetError] = useState('');
  const fontSaveTimer = useRef<number | null>(null);

  useEffect(() => {
    setFontSizes({
      title: settings.titleFontSize || 22,
      passage: settings.passageFontSize || 15,
      option: settings.optionFontSize || 12,
    });
    setFontFamily(settings.fontFamily || 'LXGW WenKai');
    setLineHeights(resolveLineHeights(settings));
    setTheme(settings.theme || 'light');
    setDailyGoal(String(settings.dailyGoal || 20));
    setDailyMinutes(String(settings.dailyMinutes || 60));
  }, [settings]);

  useEffect(() => {
    if (user.role === 'admin') void loadBackups();
  }, [user.role]);

  useEffect(() => {
    if (focusSection !== 'countdowns') return undefined;
    const timer = window.setTimeout(() => {
      countdownSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusSection]);

  const countdownIncludeExamDay = Boolean(settings.countdownIncludeExamDay);
  const upcomingCountdowns = sortByExamDate(
    countdowns.filter((countdown) => countdownState(countdown, countdownIncludeExamDay).status !== 'past'),
  );
  const pastCountdowns = sortByExamDate(
    countdowns.filter((countdown) => countdownState(countdown, countdownIncludeExamDay).status === 'past'),
  ).reverse();

  function resetCountdownForm() {
    setCountdownForm(emptyCountdownForm());
    setEditingCountdown(null);
  }

  function startEditCountdown(countdown: ExamCountdown) {
    setEditingCountdown(countdown);
    setCountdownForm({
      name: countdown.name,
      examDate: countdown.examDate,
      note: countdown.note,
      color: countdown.color,
      includeExamDay:
        countdown.includeExamDay == null ? 'inherit' : countdown.includeExamDay ? 'include' : 'exclude',
    });
    setCountdownError('');
    setCountdownNotice('');
    window.setTimeout(() => {
      countdownSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }

  async function saveCountdown(event: FormEvent) {
    event.preventDefault();
    const name = countdownForm.name.trim();
    if (!name) {
      setCountdownError('请输入考试名称');
      return;
    }
    if (!countdownForm.examDate) {
      setCountdownError('请选择考试日期');
      return;
    }
    setCountdownBusy(true);
    setCountdownError('');
    setCountdownNotice('');
    const payload = {
      name,
      examDate: countdownForm.examDate,
      note: countdownForm.note.trim(),
      color: countdownForm.color,
      includeExamDay:
        countdownForm.includeExamDay === 'inherit' ? null : countdownForm.includeExamDay === 'include',
    };
    try {
      if (editingCountdown) {
        await countdownApi.update(editingCountdown.id, payload);
        setCountdownNotice('考试倒计时已更新');
      } else {
        await countdownApi.create(payload);
        setCountdownNotice('考试倒计时已添加');
      }
      await onCountdownsChanged();
      resetCountdownForm();
    } catch (nextError) {
      setCountdownError(nextError instanceof Error ? nextError.message : '保存考试倒计时失败');
    } finally {
      setCountdownBusy(false);
    }
  }

  async function removeCountdown(countdown: ExamCountdown) {
    if (!window.confirm(`删除「${countdown.name}」的考试倒计时？`)) return;
    setCountdownBusy(true);
    setCountdownError('');
    setCountdownNotice('');
    try {
      await countdownApi.remove(countdown.id);
      await onCountdownsChanged();
      if (editingCountdown?.id === countdown.id) resetCountdownForm();
      setCountdownNotice('考试倒计时已删除');
    } catch (nextError) {
      setCountdownError(nextError instanceof Error ? nextError.message : '删除考试倒计时失败');
    } finally {
      setCountdownBusy(false);
    }
  }

  async function changeCountdownIncludeExamDay(value: boolean) {
    setCountdownError('');
    try {
      await onSave({ countdownIncludeExamDay: value });
    } catch (nextError) {
      setCountdownError(nextError instanceof Error ? nextError.message : '保存倒计时口径失败');
    }
  }

  async function loadBackups() {
    setError('');
    try {
      setBackup(await backupApi.list());
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '读取备份信息失败');
    }
  }

  async function createBackup() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await backupApi.create();
      setNotice(`已创建备份 ${result.backup.name}`);
      await loadBackups();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建备份失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeBackup(name: string) {
    if (!window.confirm(`删除备份「${name}」？该操作无法撤销。`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await backupApi.remove(name);
      setNotice('备份文件已删除');
      await loadBackups();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除备份失败');
    } finally {
      setBusy(false);
    }
  }

  async function restoreBackup(name: string) {
    const confirmed = window.confirm(
      `恢复备份「${name}」？\n当前账号、题库、题目、图片和学习记录都会被这份备份覆盖。\n恢复前会自动创建一份当前数据的安全备份；恢复完成后页面会刷新。`,
    );
    if (!confirmed) return;
    setBusy(true);
    setRestoring(name);
    setError('');
    setNotice('');
    try {
      await backupApi.restore(name);
      setNotice('数据恢复成功，正在刷新页面…');
      window.setTimeout(() => window.location.reload(), 700);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '恢复备份失败');
      setRestoring('');
      setBusy(false);
    }
  }

  async function resetRecords() {
    if (resetText.trim() !== '清空') {
      setResetError('请输入“清空”两个字后再确认');
      return;
    }
    setBusy(true);
    setResetError('');
    setError('');
    setNotice('');
    try {
      await practiceApi.resetRecords();
      await onRecordsCleared();
      setResetOpen(false);
      setResetText('');
      setNotice('当前账号的学习记录已清空，题库内容保留。');
    } catch (nextError) {
      setResetError(nextError instanceof Error ? nextError.message : '清空学习记录失败');
    } finally {
      setBusy(false);
    }
  }

  async function loadSystemFonts() {
    setFontBusy(true);
    setFontNotice('');
    try {
      const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
      if (!query) throw new Error('当前环境不支持读取系统字体');
      const fonts = await query();
      const families = [...new Set(fonts.map((font) => font.family).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      setSystemFonts(families);
      setFontNotice(`已读取 ${families.length} 个系统字体`);
    } catch (nextError) {
      setFontNotice(nextError instanceof Error ? nextError.message : '未获得字体读取权限');
    } finally {
      setFontBusy(false);
    }
  }

  function applyFontPreview(sizes: typeof fontSizes, family: string, heights: LineHeights = lineHeights) {
    const root = document.documentElement;
    const cleanFamily = family.replace(/["\\]/g, '');
    root.style.setProperty('--title-font-size', `${sizes.title}px`);
    root.style.setProperty('--passage-font-size', `${sizes.passage}px`);
    root.style.setProperty('--option-font-size', `${sizes.option}px`);
    root.style.setProperty('--passage-line-height', String(heights.passage));
    root.style.setProperty('--option-line-height', String(heights.option));
    root.style.setProperty('--analysis-line-height', String(heights.analysis));
    root.style.setProperty('--answer-line-height', String(heights.answer));
    root.style.setProperty('--ui-line-height', String(heights.ui));
    root.style.setProperty('--ui-scale', String(FIXED_INTERFACE_FONTS.ui / 12));
    root.style.setProperty('--reading-scale', '1');
    root.style.setProperty(
      '--font-sans',
      `"${cleanFamily}", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`,
    );
    root.style.setProperty('--font-serif', `"${cleanFamily}", "Songti SC", "STSong", serif`);
  }

  function scheduleFontSave(sizes: typeof fontSizes, family: string, heights: LineHeights = lineHeights) {
    if (fontSaveTimer.current != null) window.clearTimeout(fontSaveTimer.current);
    fontSaveTimer.current = window.setTimeout(() => {
      void onSave({
        fontFamily: family,
        passageLineHeight: heights.passage,
        optionLineHeight: heights.option,
        analysisLineHeight: heights.analysis,
        answerLineHeight: heights.answer,
        uiLineHeight: heights.ui,
        lineHeight: heights.passage,
        titleFontSize: sizes.title,
        passageFontSize: sizes.passage,
        optionFontSize: sizes.option,
      }).catch(() => undefined);
    }, 350);
  }

  function changeFontSize(key: keyof typeof fontSizes, value: number) {
    const next = { ...fontSizes, [key]: value };
    setFontSizes(next);
    applyFontPreview(next, fontFamily, lineHeights);
    scheduleFontSave(next, fontFamily, lineHeights);
  }

  function changeFontFamily(value: string) {
    setFontFamily(value);
    applyFontPreview(fontSizes, value, lineHeights);
    scheduleFontSave(fontSizes, value, lineHeights);
  }

  function changeLineHeight(key: LineHeightKey, value: number) {
    const next = { ...lineHeights, [key]: value };
    setLineHeights(next);
    applyFontPreview(fontSizes, fontFamily, next);
    scheduleFontSave(fontSizes, fontFamily, next);
  }

  function resetFontSettings() {
    const defaults = { title: 22, passage: 15, option: 12 };
    const defaultHeights = resolveLineHeights(DEFAULT_SETTINGS);
    setFontSizes(defaults);
    setFontFamily('LXGW WenKai');
    setLineHeights(defaultHeights);
    applyFontPreview(defaults, 'LXGW WenKai', defaultHeights);
    scheduleFontSave(defaults, 'LXGW WenKai', defaultHeights);
  }

  async function saveFont() {
    setError('');
    try {
      await onSave({
        fontFamily,
        titleFontSize: fontSizes.title,
        passageFontSize: fontSizes.passage,
        optionFontSize: fontSizes.option,
        passageLineHeight: lineHeights.passage,
        optionLineHeight: lineHeights.option,
        analysisLineHeight: lineHeights.analysis,
        answerLineHeight: lineHeights.answer,
        uiLineHeight: lineHeights.ui,
        lineHeight: lineHeights.passage,
      });
      setNotice('字体和行间距设置已保存');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存字体设置失败');
    }
  }

  async function saveGoal() {
    setError('');
    try {
      await onSave({
        dailyGoal: Math.max(1, Math.min(2000, Number(dailyGoal) || 20)),
        dailyMinutes: Math.max(1, Math.min(1440, Number(dailyMinutes) || 60)),
      });
      await onGoalChanged();
      setNotice('每日目标已保存');
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存每日目标失败');
    }
  }

  const fontOptions = [...new Set([fontFamily, ...COMMON_FONTS, ...systemFonts])]
    .filter((font) => !fontSearch.trim() || font.toLowerCase().includes(fontSearch.trim().toLowerCase()))
    .slice(0, 400);

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <h1>系统设置</h1>
          <p className="page-sub">字体、外观、每日目标、账号与本地数据。</p>
        </div>
      </div>

      {notice ? (
        <div className="success-bar">
          <span>{notice}</span>
          <button type="button" className="notice-close" onClick={() => setNotice('')} aria-label="关闭提示">
            <Icon name="close" className="sm" />
          </button>
        </div>
      ) : null}
      <ErrorBar message={error} onClose={() => setError('')} />

      <div className="settings-panel">
        <div className="settings-block">
          <div className="settings-block-head">
            <div>
              <h2>字体与行间距</h2>
              <p>系统界面字号已固定：侧边栏 14px、页面标题 19px、页面说明 13px、区块标题 15px、按钮 12px、系统界面 16px，不再通过滑杆调整。答题页标题、材料/题干和选项字号仍可调节；行间距可按材料/题干、选项、解析/参考答案、作答/笔记和系统界面分别调节。</p>
            </div>
            <span className="badge">全局排版</span>
          </div>
          <div className="font-size-grid">
            {([
              ['title', '答题页标题', 10, 48],
              ['passage', '材料 / 题干', 12, 36],
              ['option', '选项字号', 10, 32],
            ] as const).map(([key, label, min, max]) => (
              <label className="font-size-control" key={key}>
                <span>{label}</span>
                <div>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step="1"
                    value={fontSizes[key]}
                    onChange={(event) => changeFontSize(key, Number(event.target.value))}
                  />
                  <b>{fontSizes[key]}px</b>
                </div>
              </label>
            ))}
          </div>

          <div className="settings-subhead line-height-head">
            <div>
              <strong>行间距</strong>
              <span>不同内容位置独立调节</span>
            </div>
            <span className="badge">阅读与界面</span>
          </div>
          <div className="font-size-grid line-height-grid">
            {LINE_HEIGHT_OPTIONS.map(([key, label]) => (
              <label className="font-size-control" key={key}>
                <span>{label}</span>
                <div>
                  <input
                    type="range"
                    min="1.2"
                    max="2.6"
                    step="0.1"
                    value={lineHeights[key]}
                    onChange={(event) => changeLineHeight(key, Number(event.target.value))}
                  />
                  <b>{lineHeights[key].toFixed(1)}×</b>
                </div>
              </label>
            ))}
          </div>

          <label className="font-family-setting">
            <span>字体样式（全局统一）</span>
            <div className="font-picker-row">
              <input
                value={fontSearch}
                onChange={(event) => setFontSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && fontSearch.trim()) {
                    changeFontFamily(fontSearch.trim());
                    setFontSearch('');
                    event.preventDefault();
                  }
                }}
                placeholder="搜索字体，回车直接使用…"
              />
              <select value={fontFamily} onChange={(event) => changeFontFamily(event.target.value)}>
                {fontOptions.map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
              <button className="ghost small" type="button" onClick={() => void loadSystemFonts()} disabled={fontBusy}>
                <Icon name="refresh" className="sm" />
                {fontBusy ? '读取中…' : '读取系统字体'}
              </button>
              <button className="ghost small" type="button" onClick={resetFontSettings}>
                恢复默认
              </button>
            </div>
          </label>

          <div
            className="font-preview multi-font-preview"
            style={{ fontFamily: `"${fontFamily}", "PingFang SC", sans-serif` }}
          >
            <div>
              <span>答题页标题</span>
              <p style={{ fontSize: `${fontSizes.title}px` }}>言语理解题库</p>
            </div>
            <div>
              <span>材料 / 题干</span>
              <p style={{ fontSize: `${fontSizes.passage}px`, lineHeight: lineHeights.passage }}>
                生产性服务业包括研发设计、信息数据、人力资源、现代物流等领域，涉及农业、工业等产业的多个环节。
              </p>
            </div>
            <div>
              <span>选项</span>
              <p style={{ fontSize: `${fontSizes.option}px`, lineHeight: lineHeights.option }}>
                A. 应进一步推动生产性服务业高质量发展
              </p>
            </div>
          </div>
          <div className="settings-block-foot">
            <span className="hint font-notice">
              {fontNotice || '点击“读取系统字体”可加载本机字体列表；未授权时可直接输入已安装字体名称后回车。'}
              {fontNotice ? (
                <button type="button" className="error-close" onClick={() => setFontNotice('')} aria-label="关闭提示">
                  <Icon name="close" className="sm" />
                </button>
              ) : null}
            </span>
            <button className="primary settings-save" onClick={() => void saveFont()}>
              保存字体与行距
            </button>
          </div>
        </div>

        <div className="settings-block">
          <div className="settings-block-head">
            <div>
              <h2>外观</h2>
              <p>主题会应用到整个工作台。</p>
            </div>
          </div>
          <div className="theme-options">
            {[
              ['light', '浅色 · 米色书卷'],
              ['dark', '深色 · 墨色'],
              ['system', '跟随系统'],
            ].map(([value, label]) => (
              <button
                key={value}
                className={theme === value ? 'active' : ''}
                onClick={() => {
                  setTheme(value as UserSettings['theme']);
                  void onSave({ theme: value as UserSettings['theme'] }).catch(() => undefined);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-block">
          <div className="settings-block-head">
            <div>
              <h2>每日目标</h2>
              <p>完成目标题量后自动打卡；也可以随时手动打卡。</p>
            </div>
          </div>
          <div className="goal-settings">
            <label>
              <span>每日题量</span>
              <input type="number" min="1" value={dailyGoal} onChange={(event) => setDailyGoal(event.target.value)} />
            </label>
            <span>题</span>
            <label>
              <span>专注时长</span>
              <input type="number" min="1" value={dailyMinutes} onChange={(event) => setDailyMinutes(event.target.value)} />
            </label>
            <span>分钟</span>
            <button className="primary settings-save" onClick={() => void saveGoal()}>
              保存目标
            </button>
          </div>
        </div>
      </div>

      <div className="settings-panel countdown-settings-panel" id="countdown-settings" ref={countdownSectionRef}>
        <div className="settings-block">
          <div className="settings-block-head">
            <div>
              <h2>考试倒计时</h2>
              <p>可以添加多场考试；首页显示最近一场，已过期考试集中保存在「查看过往考试」中。</p>
            </div>
            <span className="badge">{upcomingCountdowns.length} 场考试</span>
          </div>

          <label className="countdown-global-toggle">
            <input
              type="checkbox"
              checked={countdownIncludeExamDay}
              onChange={(event) => void changeCountdownIncludeExamDay(event.target.checked)}
            />
            <span>
              <strong>考试当天计入倒计时</strong>
              <small>
                关闭时，考试前一天显示「还剩 1 天」；开启后会把考试当天也计入。考试当天始终显示「今天考试」。
              </small>
            </span>
          </label>

          {countdownNotice ? (
            <div className="success-bar countdown-notice">
              <span>{countdownNotice}</span>
              <button type="button" className="notice-close" onClick={() => setCountdownNotice('')} aria-label="关闭提示">
                <Icon name="close" className="sm" />
              </button>
            </div>
          ) : null}
          <ErrorBar message={countdownError} onClose={() => setCountdownError('')} />

          <form className="countdown-form" onSubmit={saveCountdown}>
            <label>
              <span>考试名称</span>
              <input
                value={countdownForm.name}
                onChange={(event) => setCountdownForm({ ...countdownForm, name: event.target.value })}
                placeholder="例如：2026 国考"
              />
            </label>
            <label>
              <span>考试日期</span>
              <input
                type="date"
                value={countdownForm.examDate}
                onChange={(event) => setCountdownForm({ ...countdownForm, examDate: event.target.value })}
              />
            </label>
            <label className="full">
              <span>备注（可选）</span>
              <input
                value={countdownForm.note}
                onChange={(event) => setCountdownForm({ ...countdownForm, note: event.target.value })}
                placeholder="例如：记得打印准考证"
              />
            </label>
            <label>
              <span>当天口径</span>
              <select
                value={countdownForm.includeExamDay}
                onChange={(event) =>
                  setCountdownForm({
                    ...countdownForm,
                    includeExamDay: event.target.value as CountdownFormState['includeExamDay'],
                  })
                }
              >
                <option value="inherit">
                  跟随全局（{countdownIncludeExamDay ? '计入当天' : '不计入当天'}）
                </option>
                <option value="include">计入当天</option>
                <option value="exclude">不计入当天</option>
              </select>
            </label>
            <div className="countdown-color-field">
              <span>颜色</span>
              <div>
                {COUNTDOWN_COLORS.map((color) => (
                  <button
                    type="button"
                    key={color.value}
                    className={countdownForm.color === color.value ? 'active' : ''}
                    style={{ background: color.value }}
                    onClick={() => setCountdownForm({ ...countdownForm, color: color.value })}
                    title={color.label}
                    aria-label={color.label}
                  />
                ))}
              </div>
            </div>
            <div className="countdown-form-actions">
              <button className="primary" type="submit" disabled={countdownBusy}>
                {countdownBusy ? '正在保存…' : editingCountdown ? '保存修改' : '添加考试'}
              </button>
              {editingCountdown ? (
                <button className="ghost" type="button" onClick={resetCountdownForm} disabled={countdownBusy}>
                  取消编辑
                </button>
              ) : null}
            </div>
          </form>

          <div className="countdown-setting-list">
            <div className="countdown-setting-head">
              <h3>即将到来</h3>
              <button
                className="ghost small"
                type="button"
                onClick={() => setPastCountdownsOpen(true)}
                disabled={!pastCountdowns.length}
              >
                <Icon name="calendar" className="sm" />
                查看过往考试（{pastCountdowns.length}）
              </button>
            </div>
            {upcomingCountdowns.length ? (
              upcomingCountdowns.map((countdown) => (
                <div
                  className="countdown-setting-row"
                  key={countdown.id}
                  style={{ ['--countdown-accent' as string]: countdown.color }}
                >
                  <span className="countdown-dot" />
                  <div className="countdown-setting-main">
                    <strong>{countdown.name}</strong>
                    <span>
                      {formatCountdownDate(countdown.examDate)}
                      {countdown.note ? ` · ${countdown.note}` : ''}
                    </span>
                  </div>
                  <b>{countdownValueText(countdown, countdownIncludeExamDay)}</b>
                  <div className="countdown-setting-actions">
                    <button className="ghost small" type="button" onClick={() => startEditCountdown(countdown)}>
                      编辑
                    </button>
                    <button
                      className="ghost small danger"
                      type="button"
                      onClick={() => void removeCountdown(countdown)}
                      disabled={countdownBusy}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="hint">还没有即将到来的考试，请使用上方表单添加。</p>
            )}
          </div>
        </div>
      </div>

      <div className="settings-panel backup-merged-panel">
        <div className="settings-section">
          <div>
            <h2>自动备份</h2>
            <p>每天自动创建完整备份，保留最近 7 份；备份包含数据库与题库图片，存放在本机数据目录。</p>
          </div>
          {user.role === 'admin' ? (
            <button className="primary" onClick={() => void createBackup()} disabled={busy}>
              {busy ? '正在备份…' : '立即备份'}
            </button>
          ) : (
            <span className="count-pill">由管理员维护</span>
          )}
        </div>
        {user.role === 'admin' ? (
          <div className="backup-record-section">
            <div className="panel-head">
              <div>
                <h2>备份记录</h2>
                <p>可下载备份包，或直接恢复备份覆盖当前数据；恢复前会自动保存一份当前数据。</p>
              </div>
              <button className="ghost small" onClick={() => void loadBackups()} disabled={busy}>
                <Icon name="refresh" className="sm" />
                刷新
              </button>
            </div>
            {backup?.backups.length ? (
              <div className="backup-list">
                {backup.backups.map((item) => (
                  <div className="backup-row" key={item.name}>
                    <span className={`backup-dot ${item.reason}`} />
                    <div>
                      <strong>{item.name}</strong>
                      <span>
                        {new Date(item.createdAt).toLocaleString('zh-CN')} ·{' '}
                        {item.size >= 1024 * 1024
                          ? `${(item.size / 1024 / 1024).toFixed(1)} MB`
                          : `${Math.max(1, Math.round(item.size / 1024))} KB`}
                        {item.reason === 'auto' ? ' · 自动' : ' · 手动'}
                      </span>
                    </div>
                    <div className="backup-actions">
                      <button
                        className="ghost small"
                        onClick={() => void restoreBackup(item.name)}
                        disabled={busy}
                      >
                        <Icon name="refresh" className="sm" />
                        {restoring === item.name ? '恢复中…' : '恢复'}
                      </button>
                      <a className="ghost small" href={`/api/backups/${encodeURIComponent(item.name)}/download`} download>
                        下载
                      </a>
                      <button className="ghost small danger" onClick={() => void removeBackup(item.name)} disabled={busy}>
                        <Icon name="trash" className="sm" />
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="hint">还没有备份记录。首次自动备份会在启动后创建。</p>
            )}
          </div>
        ) : null}
      </div>

      <div className="settings-panel danger-panel">
        <div className="settings-section">
          <div>
            <h2>清空学习记录</h2>
            <p>删除当前账号的错题、收藏、笔记、答题记录、打卡和未完成答题；题库与题目不会被删除。</p>
          </div>
          <button className="ghost danger" onClick={() => setResetOpen(true)} disabled={busy}>
            <Icon name="trash" className="sm" />
            清空记录
          </button>
        </div>
      </div>

      {pastCountdownsOpen ? (
        <Modal
          title="过往考试"
          subtitle={`共 ${pastCountdowns.length} 场，按日期由近到远排列`}
          onClose={() => setPastCountdownsOpen(false)}
          footer={
            <button className="primary" onClick={() => setPastCountdownsOpen(false)}>
              关闭
            </button>
          }
        >
          <div className="countdown-list">
            {pastCountdowns.length ? (
              pastCountdowns.map((countdown) => (
                <div
                  className="countdown-row"
                  key={countdown.id}
                  style={{ ['--countdown-accent' as string]: countdown.color }}
                >
                  <span className="countdown-dot" />
                  <div className="countdown-row-main">
                    <strong>{countdown.name}</strong>
                    <span>
                      {formatCountdownDate(countdown.examDate)}
                      {countdown.note ? ` · ${countdown.note}` : ''}
                    </span>
                  </div>
                  <b>{countdownValueText(countdown, countdownIncludeExamDay)}</b>
                  <div className="countdown-setting-actions">
                    <button
                      className="ghost small"
                      type="button"
                      onClick={() => {
                        setPastCountdownsOpen(false);
                        startEditCountdown(countdown);
                      }}
                    >
                      编辑
                    </button>
                    <button
                      className="ghost small danger"
                      type="button"
                      onClick={() => void removeCountdown(countdown)}
                      disabled={countdownBusy}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="hint">还没有已结束的考试。</p>
            )}
          </div>
        </Modal>
      ) : null}

      {resetOpen ? (
        <Modal
          title="清空学习记录"
          subtitle="题库与题目不会被删除"
          onClose={() => {
            if (busy) return;
            setResetOpen(false);
            setResetText('');
            setResetError('');
          }}
          footer={
            <>
              <button
                className="ghost"
                onClick={() => {
                  setResetOpen(false);
                  setResetText('');
                  setResetError('');
                }}
                disabled={busy}
              >
                取消
              </button>
              <button
                className="danger-primary"
                onClick={() => void resetRecords()}
                disabled={busy || resetText.trim() !== '清空'}
              >
                {busy ? '正在清空…' : '确认清空'}
              </button>
            </>
          }
        >
          <div className="danger-confirm">
            <p>将删除当前账号的错题、收藏、笔记、答题记录、打卡和未完成答题，操作无法撤销。</p>
            <label>
              <span>请输入“清空”以确认</span>
              <input
                autoFocus
                value={resetText}
                onChange={(event) => {
                  setResetText(event.target.value);
                  setResetError('');
                }}
                placeholder="清空"
              />
            </label>
            <ErrorBar message={resetError} onClose={() => setResetError('')} />
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

function AdminUsers({ currentUser }: { currentUser: User }) {
  const [users, setUsers] = useState<User[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ username: '', displayName: '', password: '', role: 'user' as Role });
  const [passwordTarget, setPasswordTarget] = useState<User | null>(null);
  const [passwordValue, setPasswordValue] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [resetSystemOpen, setResetSystemOpen] = useState(false);
  const [resetSystemText, setResetSystemText] = useState('');
  const [resetSystemError, setResetSystemError] = useState('');
  const [resetSystemBusy, setResetSystemBusy] = useState(false);

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    try {
      const result = await api.users();
      setUsers(result.users);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法读取账号');
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.createUser(form);
      setForm({ username: '', displayName: '', password: '', role: 'user' });
      await load();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '创建失败');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(target: User) {
    const status = target.status === 'active' ? 'disabled' : 'active';
    try {
      await api.updateUser(target.id, { status });
      await load();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '更新失败');
    }
  }

  function openSystemReset() {
    setResetSystemOpen(true);
    setResetSystemText('');
    setResetSystemError('');
  }

  async function resetSystem() {
    if (resetSystemText.trim() !== '删除') {
      setResetSystemError('请输入“删除”两个字后再确认');
      return;
    }
    setResetSystemBusy(true);
    setResetSystemError('');
    try {
      await api.resetSystem(resetSystemText.trim());
      window.location.reload();
    } catch (nextError) {
      setResetSystemError(nextError instanceof Error ? nextError.message : '清空系统失败');
      setResetSystemBusy(false);
    }
  }

  function openPasswordReset(target: User) {
    setPasswordTarget(target);
    setPasswordValue('');
    setPasswordError('');
    setError('');
    setNotice('');
  }

  async function submitPasswordReset() {
    if (!passwordTarget) return;
    if (passwordValue.length < 8) {
      setPasswordError('新密码至少需要 8 位');
      return;
    }
    setPasswordBusy(true);
    setPasswordError('');
    try {
      await api.updateUser(passwordTarget.id, { password: passwordValue });
      setNotice(`已重置 @${passwordTarget.username} 的密码`);
      setPasswordTarget(null);
      setPasswordValue('');
    } catch (nextError) {
      setPasswordError(nextError instanceof Error ? nextError.message : '重置密码失败');
    } finally {
      setPasswordBusy(false);
    }
  }

  return (
    <section className="admin-panel">
      <div className="section-head">
        <div>
          <div className="eyebrow">管理员</div>
        </div>
        <span className="count-pill">{users.length} 个账号</span>
      </div>
      {notice ? (
        <div className="success-bar">
          <span>{notice}</span>
          <button type="button" className="notice-close" onClick={() => setNotice('')} aria-label="关闭提示">
            <Icon name="close" className="sm" />
          </button>
        </div>
      ) : null}
      <ErrorBar message={error} onClose={() => setError('')} />
      <div className="admin-list">
        {users.map((item) => (
          <div className="user-row" key={item.id}>
            <div>
              <strong>{item.displayName}</strong>
              <span>
                @{item.username} · {item.role === 'admin' ? '管理员' : '普通用户'}
              </span>
            </div>
            <span className={`status-pill ${item.status}`}>{item.status === 'active' ? '启用中' : '已停用'}</span>
            <div className="user-row-actions">
              <button className="ghost small" onClick={() => openPasswordReset(item)}>
                重置密码
              </button>
              <button
                className="ghost small"
                onClick={() => void toggle(item)}
                disabled={item.id === currentUser.id || (item.role === 'admin' && item.status === 'active' && users.filter((x) => x.role === 'admin' && x.status === 'active').length <= 1)}
              >
                {item.status === 'active' ? '停用' : '启用'}
              </button>
              {item.id === currentUser.id && item.role === 'admin' ? (
                <button className="ghost small danger" onClick={openSystemReset}>
                  删除管理员
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <form className="create-user" onSubmit={create}>
        <div className="form-title">新增账号</div>
        <div className="create-grid">
          <label>
            <span>用户名</span>
            <input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} />
          </label>
          <label>
            <span>显示名称</span>
            <input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
          </label>
          <label>
            <span>初始密码</span>
            <input
              type="password"
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
            />
          </label>
          <label>
            <span>角色</span>
            <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as Role })}>
              <option value="user">普通用户</option>
              <option value="admin">管理员</option>
            </select>
          </label>
        </div>
        <button className="primary" disabled={busy}>
          {busy ? '正在创建…' : '创建账号'}
        </button>
      </form>

      {resetSystemOpen ? (
        <Modal
          title="删除管理员并清空系统"
          subtitle="此操作不可恢复"
          onClose={() => {
            if (resetSystemBusy) return;
            setResetSystemOpen(false);
            setResetSystemText('');
            setResetSystemError('');
          }}
          footer={
            <>
              <button
                className="ghost"
                onClick={() => {
                  setResetSystemOpen(false);
                  setResetSystemText('');
                  setResetSystemError('');
                }}
                disabled={resetSystemBusy}
              >
                取消
              </button>
              <button
                className="danger-primary"
                onClick={() => void resetSystem()}
                disabled={resetSystemBusy || resetSystemText.trim() !== '删除'}
              >
                {resetSystemBusy ? '正在清空…' : '删除并清空'}
              </button>
            </>
          }
        >
          <div className="danger-confirm">
            <p>
              将删除当前系统中的所有账号、题库、题目、图片、学习记录、打卡、答题进度和备份文件。
              系统会回到首次启动状态，需要重新创建管理员。
            </p>
            <label>
              <span>请输入“删除”以确认</span>
              <input
                autoFocus
                value={resetSystemText}
                onChange={(event) => {
                  setResetSystemText(event.target.value);
                  setResetSystemError('');
                }}
                placeholder="删除"
              />
            </label>
            <ErrorBar message={resetSystemError} onClose={() => setResetSystemError('')} />
          </div>
        </Modal>
      ) : null}

      {passwordTarget ? (
        <Modal
          title={`重置密码 · @${passwordTarget.username}`}
          subtitle="新密码至少 8 位，保存后立即生效"
          onClose={() => {
            if (passwordBusy) return;
            setPasswordTarget(null);
            setPasswordValue('');
            setPasswordError('');
          }}
          footer={
            <>
              <button
                className="ghost"
                onClick={() => {
                  setPasswordTarget(null);
                  setPasswordValue('');
                  setPasswordError('');
                }}
                disabled={passwordBusy}
              >
                取消
              </button>
              <button className="primary" onClick={() => void submitPasswordReset()} disabled={passwordBusy}>
                {passwordBusy ? '正在保存…' : '确认重置'}
              </button>
            </>
          }
        >
          <div className="password-reset-form">
            <label>
              <span>新密码</span>
              <input
                autoFocus
                type="password"
                value={passwordValue}
                onChange={(event) => {
                  setPasswordValue(event.target.value);
                  setPasswordError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void submitPasswordReset();
                  }
                }}
                placeholder="至少 8 位"
                autoComplete="new-password"
              />
            </label>
            <ErrorBar message={passwordError} onClose={() => setPasswordError('')} />
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
