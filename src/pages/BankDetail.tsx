import { useEffect, useMemo, useRef, useState } from 'react';
import {
  bankApi,
  practiceApi,
  type Bank,
  type BankProgress,
  type PracticeFilters,
  type PracticeScope,
  type QuizMode,
  type QuizSessionData,
  type Question,
} from '../api';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';

const FORMAT_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

export type SetupTab = 'sequence' | 'random' | 'wrong' | 'material' | 'exam';

const TABS: { key: SetupTab; label: string; icon: string }[] = [
  { key: 'sequence', label: '顺序练习', icon: 'layers' },
  { key: 'random', label: '随机抽题', icon: 'refresh' },
  { key: 'wrong', label: '错题重练', icon: 'xCircle' },
  { key: 'material', label: '材料题', icon: 'note' },
  { key: 'exam', label: '模拟考试', icon: 'timer' },
];

const COUNT_OPTIONS = [5, 10, 20] as const;

export function BankDetail({
  bankId,
  banks,
  bankStat,
  initialTab = 'sequence',
  savedSession,
  onBack,
  onEdit,
  onResume,
  onStart,
  onSelectBank,
  onOpenExam,
}: {
  bankId: string;
  banks?: Bank[];
  bankStat?: BankProgress;
  initialTab?: SetupTab;
  savedSession: QuizSessionData | null;
  onBack: () => void;
  onEdit: () => void;
  onResume: () => void;
  onSelectBank?: (id: string) => void;
  onOpenExam?: () => void;
  onStart: (options: {
    scope: PracticeScope;
    mode: QuizMode;
    limit: number;
    order: 'random' | 'sequence';
    filters: PracticeFilters;
    timeLimitSeconds: number | null;
    questionIds?: string[];
  }) => Promise<void>;
}) {
  const [bank, setBank] = useState<Bank | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [tab, setTab] = useState<SetupTab>(initialTab);
  const [scope, setScope] = useState<PracticeScope>('bank');
  const [mode, setMode] = useState<QuizMode>('practice');
  const [order, setOrder] = useState<'random' | 'sequence'>('sequence');
  const [chapter, setChapter] = useState('');
  const [section, setSection] = useState('');
  const [type, setType] = useState('');
  const [format, setFormat] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [materialOnly, setMaterialOnly] = useState(false);
  const [doneMode, setDoneMode] = useState<'unseen' | 'all'>('unseen');
  const [count, setCount] = useState<number | 'all'>(20);
  const [timed, setTimed] = useState(false);
  const [minutes, setMinutes] = useState('60');
  const [available, setAvailable] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [counting, setCounting] = useState(false);
  const loadSeq = useRef(0);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setScope(initialTab === 'wrong' ? 'wrong' : 'bank');
    setMode('practice');
    setOrder(initialTab === 'random' || initialTab === 'wrong' ? 'random' : 'sequence');
    setChapter('');
    setSection('');
    setType('');
    setFormat('');
    setDifficulty('');
    setMaterialOnly(initialTab === 'material');
    setDoneMode('unseen');
    setCount(20);
    setTimed(false);
    setMinutes('60');
    setAvailable(null);
    const isSwitch = Boolean(bank);
    void load(isSwitch);
  }, [bankId, initialTab]);

  async function load(isSwitch = false) {
    const seq = ++loadSeq.current;
    const startedAt = Date.now();
    if (isSwitch) setSwitching(true);
    else setLoading(true);
    setError('');
    try {
      const result = await bankApi.get(bankId);
      if (seq !== loadSeq.current) return;
      setBank(result.bank);
      setQuestions(result.questions);
      if (isSwitch) {
        const remain = 260 - (Date.now() - startedAt);
        if (remain > 0) await new Promise((resolve) => window.setTimeout(resolve, remain));
      }
    } catch (nextError) {
      if (seq !== loadSeq.current) return;
      setError(nextError instanceof Error ? nextError.message : '读取题库失败');
    } finally {
      if (seq === loadSeq.current) {
        setSwitching(false);
        setLoading(false);
      }
    }
  }

  const filters: PracticeFilters = useMemo(
    () => ({
      chapter: chapter || undefined,
      section: section || undefined,
      type: type || undefined,
      format: format || undefined,
      difficulty: difficulty || undefined,
      materialOnly,
      excludeDone: doneMode === 'unseen',
    }),
    [chapter, section, type, format, difficulty, materialOnly, doneMode],
  );

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setCounting(true);
      const globalWrong = scope === 'wrong';
      practiceApi
        .questions({
          bankId: globalWrong ? undefined : bankId,
          scope,
          limit: 1,
          order: 'sequence',
          filters: globalWrong ? {} : filters,
        })
        .then((result) => {
          if (!cancelled) setAvailable(result.total);
        })
        .catch(() => {
          if (!cancelled) setAvailable(0);
        })
        .finally(() => {
          if (!cancelled) setCounting(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, bankId, scope, filters]);

  const options = useMemo(() => {
    const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
    return {
      chapters: unique(questions.map((question) => question.chapter)),
      sections: unique(questions.map((question) => question.section || '')),
      types: unique(questions.map((question) => question.type)),
      formats: unique(questions.map((question) => question.format)),
      difficulties: unique(questions.map((question) => question.difficulty || '')),
    };
  }, [questions]);

  const materialGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    questions.forEach((question) => {
      if (!question.materialId) return;
      if (chapter && question.chapter !== chapter) return;
      if (section && (question.section || '') !== section) return;
      if (type && question.type !== type) return;
      if (format && question.format !== format) return;
      if (difficulty && (question.difficulty || '') !== difficulty) return;
      const list = groups.get(question.materialId) || [];
      list.push(question.id);
      groups.set(question.materialId, list);
    });
    return [...groups.entries()].map(([materialId, questionIds]) => ({ materialId, questionIds }));
  }, [questions, chapter, section, type, format, difficulty]);

  function chooseTab(next: SetupTab) {
    if (next === 'exam' && onOpenExam) {
      onOpenExam();
      return;
    }
    setTab(next);
    setChapter('');
    setSection('');
    setType('');
    setFormat('');
    setDifficulty('');
    if (next === 'sequence') {
      setScope('bank');
      setMode('practice');
      setOrder('sequence');
      setMaterialOnly(false);
    } else if (next === 'random') {
      setScope('bank');
      setMode('practice');
      setOrder('random');
      setMaterialOnly(false);
    } else if (next === 'wrong') {
      setScope('wrong');
      setMode('practice');
      setOrder('random');
      setMaterialOnly(false);
      setTimed(false);
    } else if (next === 'material') {
      setScope('bank');
      setMode('practice');
      setOrder('sequence');
      setMaterialOnly(true);
    } else {
      setScope('bank');
      setMode('exam');
      setOrder('sequence');
      setMaterialOnly(false);
    }
  }

  const materialSetCount = materialGroups.length;
  const desiredMaterialSets = count === 'all'
    ? materialSetCount
    : Math.min(Number(count) || 0, materialSetCount);
  const selectedMaterialGroups = materialGroups.slice(0, desiredMaterialSets);
  const materialQuestionIds = selectedMaterialGroups.flatMap((group) => group.questionIds);
  const materialQuestionCount = materialQuestionIds.length;
  const total = tab === 'material' ? materialSetCount : available ?? 0;
  const desired = tab === 'material'
    ? desiredMaterialSets
    : tab === 'wrong'
      ? Math.min(total, 200)
      : count === 'all'
        ? Math.min(total, 200)
        : Math.min(Number(count), total);
  const overMaterialLimit = tab === 'material' && materialQuestionCount > 500;
  const canStart = Boolean(bank) && total > 0 && desired > 0 && !counting && !overMaterialLimit;
  const completion = bankStat?.questionCount ? Math.round((bankStat.doneCount / bankStat.questionCount) * 100) : 0;
  const accuracy = bankStat?.accuracy || 0;
  const resumeHere = savedSession && (!savedSession.bankId || savedSession.bankId === bankId);
  const tabLabel = TABS.find((item) => item.key === tab)?.label || '练习';
  const timeLimitSeconds = timed ? Math.max(1, Number(minutes) || 60) * 60 : null;

  async function start() {
    if (!bank || !canStart) return;
    setStarting(true);
    setError('');
    try {
      if (tab === 'material') {
        const groups = order === 'random'
          ? [...selectedMaterialGroups].sort(() => Math.random() - 0.5)
          : selectedMaterialGroups;
        await onStart({
          scope: 'bank',
          mode,
          limit: groups.reduce((sum, group) => sum + group.questionIds.length, 0),
          order: 'sequence',
          filters: {},
          timeLimitSeconds,
          questionIds: groups.flatMap((group) => group.questionIds),
        });
        return;
      }
      await onStart({
        scope,
        mode,
        limit: desired,
        order,
        filters: scope === 'wrong' ? {} : filters,
        timeLimitSeconds,
      });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法开始练习');
    } finally {
      setStarting(false);
    }
  }

  if (loading) return <div className="empty-panel">正在读取题库…</div>;
  if (!bank) {
    return (
      <div className="empty-panel">
        <h2>题库不存在</h2>
        <p>{error || '该题库可能已被移除。'}</p>
        <button className="primary" onClick={onBack}>
          返回题库大厅
        </button>
      </div>
    );
  }

  return (
    <section className={`page bank-detail-page ${switching ? 'is-switching' : ''}`}>
      <div className={`bank-switch-overlay ${switching ? 'visible' : ''}`} aria-hidden={!switching}>
        <span className="bank-switch-spinner" />
        <span>正在切换题库…</span>
      </div>
      <div className="editor-head">
        <button className="ghost small" onClick={onBack}>
          <Icon name="chevronLeft" className="sm" />
          返回
        </button>
        <div className="editor-title">
          <div className="bank-dot" style={{ background: bank.accent }} />
          <div>
            <h1>练习设置</h1>
            <p>{bank.name} · {[bank.module, bank.subject].filter(Boolean).join(' · ') || '未分类'} · {questions.length} 题</p>
          </div>
        </div>
        <div className="head-actions">
          <a className="ghost template-link" href={`/api/banks/${bankId}/export`} download>
            <Icon name="download" className="sm" />
            导出题库
          </a>
          <button className="ghost" onClick={onEdit}>
            <Icon name="edit" className="sm" />
            编辑题目
          </button>
        </div>
      </div>

      <ErrorBar message={error} onClose={() => setError('')} />

      {resumeHere ? (
        <div className="continue-banner bank-continue">
          <div className="continue-icon">
            <Icon name="play" />
          </div>
          <div>
            <strong>上次答题还没有结束</strong>
            <span>
              {savedSession?.bankName || bank.name} · 第 {(savedSession?.index || 0) + 1} / {savedSession?.ids.length || 0} 题
            </span>
          </div>
          <button className="accent-button" onClick={onResume}>
            继续答题
          </button>
        </div>
      ) : null}

      <div className="practice-setup-layout">
        <div className="practice-setup-main">
          <div className="practice-card-head">
            <div>
              <div className="eyebrow">开始学习</div>
              <h2>练习设置</h2>
            </div>
            <span className="badge green">{tabLabel}</span>
          </div>

          <div className="practice-tabs">
            {TABS.map((item) => (
              <button
                key={item.key}
                className={tab === item.key ? 'active' : ''}
                onClick={() => chooseTab(item.key)}
              >
                <Icon name={item.icon} className="sm" />
                {item.label}
              </button>
            ))}
          </div>

          <div className="setup-card">
            {tab === 'wrong' ? (
              <div className="wrong-retry-panel">
                <div className="wrong-retry-icon"><Icon name="xCircle" /></div>
                <div>
                  <strong>全局错题本</strong>
                  <p>{counting ? '正在读取错题本…' : `当前共有 ${total} 道错题可重练。`}</p>
                  <span>不再受当前题库、章节或作答形式限制，直接使用错题本中的数据。</span>
                </div>
              </div>
            ) : (
              <>
            <span className="setup-label">范围</span>
            <div className="filter-grid">
              <label>
                <span>题库</span>
                {banks?.length && onSelectBank ? (
                  <select value={bank.id} onChange={(event) => onSelectBank(event.target.value)}>
                    {banks.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}（{item.questionCount} 题）
                      </option>
                    ))}
                  </select>
                ) : (
                  <select value={bank.id} disabled>
                    <option>{bank.name}</option>
                  </select>
                )}
              </label>
              <label>
                <span>章</span>
                <select value={chapter} onChange={(event) => setChapter(event.target.value)}>
                  <option value="">全部章节</option>
                  {options.chapters.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>节</span>
                <select value={section} onChange={(event) => setSection(event.target.value)}>
                  <option value="">全部小节</option>
                  {options.sections.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>知识题型</span>
                <select value={type} onChange={(event) => setType(event.target.value)}>
                  <option value="">全部题型</option>
                  {options.types.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>作答形式</span>
                <select value={format} onChange={(event) => setFormat(event.target.value)}>
                  <option value="">全部形式</option>
                  {options.formats.map((value) => (
                    <option key={value} value={value}>
                      {FORMAT_LABEL[value] || value}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>难度</span>
                <select value={difficulty} onChange={(event) => setDifficulty(event.target.value)}>
                  <option value="">全部难度</option>
                  {options.difficulties.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="setup-divider" />
            <div className="count-section-row">
              <div>
                <span className="setup-label">{tab === 'material' ? '材料套数' : '题量'}</span>
                <div className="count-options">
                  {COUNT_OPTIONS.map((value) => (
                    <button
                      key={value}
                      className={count === value ? 'active' : ''}
                      onClick={() => setCount(value)}
                    >
                      {value} {tab === 'material' ? '套' : '题'}
                    </button>
                  ))}
                  <button className={count === 'all' ? 'active' : ''} onClick={() => setCount('all')}>
                    全部
                  </button>
                </div>
              </div>
              {tab !== 'material' ? (
                <div className="done-filter">
                  <span className="setup-label">做题范围</span>
                  <div className="segmented done-filter-options">
                    <button
                      className={doneMode === 'unseen' ? 'active' : ''}
                      onClick={() => setDoneMode('unseen')}
                    >
                      仅未做
                    </button>
                    <button
                      className={doneMode === 'all' ? 'active' : ''}
                      onClick={() => setDoneMode('all')}
                    >
                      包含已做
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="setup-divider" />
            <div className="setup-controls">
              <div>
                <span className="setup-label">出题顺序</span>
                <div className="segmented">
                  <button className={order === 'sequence' ? 'active' : ''} onClick={() => setOrder('sequence')}>
                    题库顺序
                  </button>
                  <button className={order === 'random' ? 'active' : ''} onClick={() => setOrder('random')}>
                    随机打乱
                  </button>
                </div>
              </div>
              <div>
                <span className="setup-label">反馈方式</span>
                <div className="segmented">
                  <button className={mode === 'practice' ? 'active' : ''} onClick={() => setMode('practice')}>
                    即时反馈
                  </button>
                  <button className={mode === 'exam' ? 'active' : ''} onClick={() => setMode('exam')}>
                    交卷后反馈
                  </button>
                </div>
              </div>
              <div>
                <span className="setup-label">计时</span>
                <div className="segmented">
                  <button className={!timed ? 'active' : ''} onClick={() => setTimed(false)}>
                    不限时
                  </button>
                  <button className={timed ? 'active' : ''} onClick={() => setTimed(true)}>
                    限时
                  </button>
                  {timed ? (
                    <label className="timer-input">
                      <input
                        type="number"
                        min="1"
                        value={minutes}
                        onChange={(event) => setMinutes(event.target.value)}
                      />
                      <span>分钟</span>
                    </label>
                  ) : null}
                </div>
              </div>
            </div>
              </>
            )}
          </div>
          <p className="hint setup-foot-hint">
            {counting
              ? '正在读取符合条件的题目…'
              : tab === 'wrong'
                ? `全局错题本共 ${total} 题，本次将重练 ${desired} 题。`
                : tab === 'material'
                  ? `当前条件共 ${total} 套材料（${materialQuestionCount} 题），本次将练习 ${desired} 套。`
                  : doneMode === 'unseen'
                    ? `当前条件下未做题共 ${total} 题，本次将练习 ${desired} 题。`
                    : `当前条件共 ${total} 题，本次将练习 ${desired} 题。`}
            {tab === 'material'
              ? (materialQuestionCount > 500 ? ' 单次最多 500 题，请减少材料套数。' : '')
              : total > 200 ? ' 单次最多 200 题。' : ''}
          </p>
        </div>

        <aside className="setup-side">
          <div className="setup-summary">
            <div className="eyebrow">本组配置</div>
            <h2>{tabLabel}</h2>
            <p className="setup-summary-desc">
              {scope === 'wrong'
                ? '从全局错题本中随机抽取，不受题库筛选影响。'
                : tab === 'material'
                  ? '按材料整组练习，一篇材料下的小题连续作答。'
                  : order === 'sequence'
                    ? '按题库顺序推进。'
                    : '从符合条件的题目中随机抽题。'}
            </p>
            <dl>
              <div>
                <dt>{scope === 'wrong' ? '来源' : '题库'}</dt>
                <dd>
                  {scope === 'wrong' ? '全局错题本' : (
                    <span className="bank-info-trigger" tabIndex={0}>
                      {bank.name}
                      <div className="bank-info-tooltip" role="tooltip">
                        <div className="bank-tip-head">
                          <strong>题库信息</strong>
                          <span>{bank.name}</span>
                        </div>
                        <p className="bank-tip-desc">{bank.description || '暂无描述'}</p>
                        <div className="bank-tip-row"><span>题库编号</span><b>{bank.prefix || '—'}</b></div>
                        <div className="bank-tip-row"><span>作答形式</span><b>{bank.formats.length} 类</b></div>
                        <div className="bank-tip-row"><span>练习进度</span><b>{bankStat?.doneCount || 0} / {questions.length}</b></div>
                        <div className="bank-tip-row"><span>正确率</span><b>{accuracy}%</b></div>
                        <div className="bank-tip-row"><span>错题数量</span><b>{bankStat?.wrongCount || 0}</b></div>
                        <div className="bank-tip-row"><span>收藏题目</span><b>{bankStat?.favoriteCount || 0}</b></div>
                      </div>
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>范围</dt>
                <dd>{scope === 'wrong' ? '错题本' : materialOnly ? '材料题' : '全题库'}</dd>
              </div>
              {scope !== 'wrong' && tab !== 'material' ? (
                <div>
                  <dt>做题范围</dt>
                  <dd>{doneMode === 'unseen' ? '仅未做' : '包含已做'}</dd>
                </div>
              ) : null}
              <div>
                <dt>题量</dt>
                <dd>
                  {tab === 'material'
                    ? `${desired} 套（${materialQuestionCount} 题）`
                    : `${desired} 题`}
                </dd>
              </div>
              <div>
                <dt>顺序</dt>
                <dd>{order === 'sequence' ? '题库顺序' : '随机打乱'}</dd>
              </div>
              <div>
                <dt>反馈</dt>
                <dd>{mode === 'practice' ? '即时反馈' : '交卷后反馈'}</dd>
              </div>
              <div>
                <dt>计时</dt>
                <dd>{timed ? `${minutes || '60'} 分钟` : '不限时'}</dd>
              </div>
            </dl>
            <button className="primary start-practice" onClick={() => void start()} disabled={!canStart || starting}>
              <Icon name="play" className="sm" />
              {starting
                ? '正在准备题目…'
                : scope === 'wrong'
                  ? '开始重练'
                  : mode === 'exam'
                    ? '开始模拟考试'
                    : '开始练习'}
            </button>
            {!canStart && !counting ? (
              <p className="hint">
                {scope === 'wrong'
                  ? '错题本中没有可重练的题目。'
                  : tab === 'material'
                    ? overMaterialLimit
                      ? '材料题单次最多 500 题，请减少材料套数。'
                      : '当前条件没有可练习的材料题。'
                    : doneMode === 'unseen' && total === 0
                      ? '当前没有未做题目，可切换为「包含已做」。'
                      : '当前条件没有可练习的题目，请调整筛选。'}
              </p>
            ) : null}
            <p className="hint">
              {scope === 'wrong'
                ? '题目来自全局错题本；答题进度会自动保存。'
                : tab === 'material'
                  ? '同一材料的全部小题会连续出现；答题进度会自动保存。'
                  : '题目来自当前题库；答题进度会自动保存。'}
            </p>
          </div>

        </aside>
      </div>
    </section>
  );
}
