import { useEffect, useState } from 'react';
import { bankApi, type BankOverview, type BankRecentAttempt } from '../api';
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

const RECENT_LABELS: Record<string, string> = {
  wrong: '错题重练',
  favorites: '收藏练习',
  custom: '跨题库综合卷',
  plan: '今日计划',
  bank: '题库练习',
};

function durationText(seconds: number) {
  if (!seconds) return '—';
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.max(1, Math.round(seconds / 60))} 分钟`;
}

function recentDate(attempt: BankRecentAttempt) {
  const date = new Date(attempt.finishedAt);
  if (Number.isNaN(date.getTime())) return '—';
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function recentLabel(attempt: BankRecentAttempt) {
  if (attempt.mode === 'exam') return '模拟考试';
  return RECENT_LABELS[attempt.scope] || '练习';
}

function Ring({ percent, value, label, color }: { percent: number; value: string; label: string; color: string }) {
  const safe = Math.max(0, Math.min(100, percent));
  return (
    <div
      className="bank-ring"
      style={{
        ['--ring-deg' as string]: `${safe * 3.6}deg`,
        ['--ring-color' as string]: color,
      }}
    >
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </div>
  );
}

export function CurrentBank({
  bankId,
  onSwitch,
  onOpenSetup,
  onOpenExam,
  onOpenStats,
  onRefresh,
}: {
  bankId: string;
  onSwitch: () => void;
  onOpenSetup: (mode: 'sequence' | 'random' | 'wrong') => void;
  onOpenExam: () => void;
  onOpenStats: () => void;
  onRefresh: () => Promise<void>;
}) {
  const [overview, setOverview] = useState<BankOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [resetting, setResetting] = useState(false);
  const [deletingAttempt, setDeletingAttempt] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    bankApi
      .overview(bankId)
      .then((result) => {
        if (!cancelled) setOverview(result);
      })
      .catch((nextError) => {
        if (!cancelled) setError(nextError instanceof Error ? nextError.message : '读取题库概览失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bankId]);

  if (loading) return <div className="empty-panel">正在读取题库概览…</div>;
  if (!overview) {
    return (
      <div className="empty-panel">
        <h2>无法读取题库</h2>
        <p>{error || '题库不存在或已被移除。'}</p>
        <button className="primary" onClick={onSwitch}>返回题库大厅</button>
      </div>
    );
  }

  async function resetProgress() {
    if (!overview || resetting) return;
    const confirmed = window.confirm(
      `重置「${overview.bank.name}」的练习进度？\n完成度、正确率、已做标签、最近练习和未完成答题都会清除；错题、收藏、笔记保留。`,
    );
    if (!confirmed) return;
    setResetting(true);
    setError('');
    try {
      await bankApi.resetProgress(bankId);
      const next = await bankApi.overview(bankId);
      setOverview(next);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '重置题库进度失败');
    } finally {
      setResetting(false);
    }
  }

  async function removeAttempt(attempt: BankRecentAttempt) {
    if (deletingAttempt) return;
    const confirmed = window.confirm(
      `删除这条练习记录？\n${recentLabel(attempt)} · ${attempt.total} 题 · 正确率 ${attempt.accuracy}%\n\n只删除历史记录，不改变题目已做状态、错题、收藏和笔记。`,
    );
    if (!confirmed) return;
    setDeletingAttempt(attempt.id);
    setError('');
    try {
      await bankApi.removeAttempt(attempt.id);
      const next = await bankApi.overview(bankId);
      setOverview(next);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除练习记录失败');
    } finally {
      setDeletingAttempt(null);
    }
  }

  const { bank, summary, chapters, recent, suggestion } = overview;
  const formatText = bank.formats.length
    ? bank.formats.map((format) => FORMAT_LABEL[format] || format).join(' / ')
    : '暂无题型';
  const unansweredPercent = summary.questionCount
    ? Math.round((summary.unanswered / summary.questionCount) * 100)
    : 0;

  return (
    <section className="page current-bank-page">
      <ErrorBar message={error} onClose={() => setError('')} />

      <div className="current-bank-hero">
        <div className="bank-overview-head">
          <div className="bank-overview-icon" style={{ ['--bank-accent' as string]: bank.accent }}>
            <Icon name="book" />
          </div>
          <div className="bank-overview-title">
            <h1>{bank.name}</h1>
            <p>
              {[bank.subject, bank.module, `${summary.questionCount} 题`, formatText, `${summary.chapterCount} 章`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="bank-overview-actions">
            <button className="ghost danger" onClick={() => void resetProgress()} disabled={resetting}>
              {resetting ? '正在重置…' : '重置进度'}
            </button>
            <button className="ghost" onClick={onSwitch}>切换题库</button>
            <button className="primary" onClick={() => onOpenSetup('sequence')} disabled={!summary.questionCount}>
              <Icon name="play" className="sm" />
              开始练习
            </button>
          </div>
        </div>

        <div className="bank-progress-hero">
          <div className="bank-progress-copy">
            <h2>本库进度</h2>
            <div className="bank-big-progress">
              <strong>{summary.doneCount}</strong>
              <span>/ {summary.questionCount} 题</span>
            </div>
            <div className="bank-progress-bar">
              <i style={{ width: `${summary.completion}%` }} />
            </div>
            <div className="bank-mini-stats">
              <div><b>{summary.noteCount}</b><span>题目记录</span></div>
              <div><b>{summary.chapterCount}</b><span>章节</span></div>
            </div>
          </div>
          <div className="bank-rings">
            <Ring percent={summary.completion} value={`${summary.completion}%`} label="完成度" color="var(--accent)" />
            <Ring percent={summary.accuracy} value={`${summary.accuracy}%`} label="正确率" color="var(--green)" />
            <Ring percent={unansweredPercent} value={`${summary.unanswered}`} label="未做" color="#c79a55" />
          </div>
        </div>
      </div>

      <div className="bank-mode-grid">
        <button className="bank-mode-card" onClick={() => onOpenSetup('sequence')}>
          <span className="bank-mode-icon"><Icon name="book" /></span>
          <span>
            <strong>顺序练习</strong>
            <small>按题库顺序推进</small>
          </span>
        </button>
        <button className="bank-mode-card" onClick={() => onOpenSetup('random')}>
          <span className="bank-mode-icon"><Icon name="refresh" /></span>
          <span>
            <strong>随机抽题</strong>
            <small>限范围随机抽取</small>
          </span>
        </button>
        <button className="bank-mode-card" onClick={() => onOpenSetup('wrong')}>
          <span className="bank-mode-icon"><Icon name="xCircle" /></span>
          <span>
            <strong>错题重练</strong>
            <small>{summary.wrongCount ? `${summary.wrongCount} 题待重练` : '本库暂无错题'}</small>
          </span>
        </button>
        <button className="bank-mode-card" onClick={onOpenExam}>
          <span className="bank-mode-icon"><Icon name="timer" /></span>
          <span>
            <strong>模拟考试</strong>
            <small>跨题库自定义组卷</small>
          </span>
          <Icon name="chevronRight" className="sm" />
        </button>
      </div>

      <div className="bank-panel bank-study-panel">
        <div className="panel-head bank-study-head">
          <div>
            <h2>学习概览</h2>
            <p>章节推进与最近练习</p>
          </div>
          <div className="bank-study-actions">
            <button className="ghost small bank-panel-link" onClick={() => onOpenSetup('sequence')}>按章节练习</button>
            <button className="ghost small bank-panel-link" onClick={onOpenStats}>统计</button>
          </div>
        </div>

        <div className="bank-study-top">
          <section className="bank-study-chapters">
            <div className="bank-study-subhead bank-study-chapter-head bank-study-chapter-line">
              <div className="bank-study-title">
                <h3>章节进度</h3>
                <span>按章节查看完成情况</span>
              </div>
              {chapters.length ? (
                <div className="bank-chapter-list bank-chapter-list-inline">
                  {chapters.map((chapter) => (
                    <div className="bank-chapter-row" key={chapter.chapter}>
                      <span className="bank-chapter-name" title={chapter.chapter}>{chapter.chapter}</span>
                      <div className="bank-chapter-bar">
                        <i style={{ width: `${chapter.completion}%` }} />
                      </div>
                      <span className="bank-chapter-count">{chapter.done}/{chapter.total}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="hint">题库中还没有章节数据。</p>
              )}
              {suggestion ? (
                <button className="ghost small bank-study-go" onClick={() => onOpenSetup('sequence')}>
                  去练习
                </button>
              ) : null}
            </div>
          </section>

          <aside className="bank-study-suggestion">
            <div className="bank-next-step">
              <span className="eyebrow">建议下一步</span>
              {suggestion ? (
                <>
                  <strong>{suggestion.chapter}</strong>
                  <p>完成度最低 · {suggestion.done}/{suggestion.total}</p>
                </>
              ) : (
                <>
                  <strong>{summary.questionCount ? '本库已全部完成' : '先导入题目'}</strong>
                  <p>{summary.questionCount ? '可以继续巩固错题或随机抽题。' : '当前题库还没有可练习的题目。'}</p>
                </>
              )}
            </div>
          </aside>
        </div>

        <section className="bank-study-recent">
          <div className="bank-study-subhead">
            <h3>本库最近练习</h3>
            <span>最近完成的练习记录</span>
          </div>
          {recent.length ? (
            <div className="bank-recent-list bank-study-recent-list">
              {recent.map((attempt) => (
                <div className="bank-recent-row" key={attempt.id}>
                  <span className="bank-recent-date">{recentDate(attempt)}</span>
                  <div className="bank-recent-main">
                    <strong>{recentLabel(attempt)}</strong>
                    <span>{attempt.total} 题 · {durationText(attempt.durationSeconds)}</span>
                  </div>
                  <div className="bank-recent-tail">
                    <b className={`bank-recent-score ${attempt.accuracy >= 60 ? 'good' : 'warn'}`}>
                      {attempt.accuracy}%
                    </b>
                    <button
                      type="button"
                      className="bank-recent-delete"
                      title="删除这条练习记录"
                      aria-label={`删除 ${recentDate(attempt)} 的${recentLabel(attempt)}记录`}
                      onClick={() => void removeAttempt(attempt)}
                      disabled={deletingAttempt === attempt.id}
                    >
                      <Icon name="trash" className="sm" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="hint">还没有练习记录。</p>
          )}
        </section>
      </div>
    </section>
  );
}
