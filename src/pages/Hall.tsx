import { useState } from 'react';
import type { Bank, DailyPlanTask, ExamCountdown, QuizSessionData, Stats } from '../api';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';
import { Modal } from '../components/Modal';
import { PlanSettings } from '../components/PlanSettings';
import {
  countdownState,
  countdownValueText,
  formatCountdownDate,
  sortByExamDate,
} from '../countdown';

const FORMAT_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

export function Hall({
  banks,
  stats,
  loading,
  savedSession,
  onOpenBank,
  onManage,
  onCheckin,
  onContinue,
  onOpenWrong,
  onOpenFavorites,
  countdowns,
  countdownIncludeExamDay,
  onOpenCountdownSettings,
  onReorderBanks,
  dailyPlan,
  onSavePlan,
  onStartPlan,
}: {
  banks: Bank[];
  stats: Stats | null;
  loading: boolean;
  savedSession: QuizSessionData | null;
  onOpenBank: (id: string) => void;
  onManage: () => void;
  onCheckin: () => Promise<void>;
  onContinue: () => void;
  onOpenWrong: () => void;
  onOpenFavorites: () => void;
  countdowns: ExamCountdown[];
  countdownIncludeExamDay: boolean;
  onOpenCountdownSettings: () => void;
  onReorderBanks: (next: Bank[]) => Promise<void>;
  dailyPlan: DailyPlanTask[];
  onSavePlan: (plan: DailyPlanTask[]) => Promise<void>;
  onStartPlan: (tasks: DailyPlanTask[]) => Promise<void>;
}) {
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkinError, setCheckinError] = useState('');
  const [countdownOpen, setCountdownOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [dragBankId, setDragBankId] = useState<string | null>(null);
  const [overBankId, setOverBankId] = useState<string | null>(null);
  const totalQuestions = stats?.totals.questions ?? banks.reduce((sum, bank) => sum + bank.questionCount, 0);
  const subjects = [...new Set(banks.map((bank) => bank.subject).filter(Boolean))];
  const formats = [...new Set(banks.flatMap((bank) => bank.formats))];
  const formatOrder = Object.keys(FORMAT_LABEL);
  const sortedFormats = [...formats].sort((a, b) => {
    const left = formatOrder.indexOf(a);
    const right = formatOrder.indexOf(b);
    return (left < 0 ? formatOrder.length : left) - (right < 0 ? formatOrder.length : right);
  });
  const checkedIn = stats?.today.checkedIn || false;
  const upcomingCountdowns = sortByExamDate(
    countdowns.filter((countdown) => countdownState(countdown, countdownIncludeExamDay).status !== 'past'),
  );
  const nearestCountdown = upcomingCountdowns[0] || null;
  const hasWrong = (stats?.totals.wrong || 0) > 0;
  const suggestedBank =
    banks.find((bank) => {
      const progress = stats?.bankProgress.find((item) => item.bankId === bank.id);
      return !progress?.doneCount;
    }) || banks[0] || null;
  const nonEmptyBanks = banks.filter((bank) => bank.questionCount > 0);
  const averageQuestions = banks.length ? Math.round(totalQuestions / banks.length) : 0;
  const maxBankQuestions = nonEmptyBanks.reduce((max, bank) => Math.max(max, bank.questionCount), 0);
  const minBankQuestions = nonEmptyBanks.length
    ? nonEmptyBanks.reduce((min, bank) => Math.min(min, bank.questionCount), nonEmptyBanks[0].questionCount)
    : 0;
  const completion = totalQuestions
    ? Math.min(100, Math.round(((stats?.totals.done || 0) / totalQuestions) * 100))
    : 0;

  const planRows = dailyPlan.flatMap((task) => {
    const bank = banks.find((item) => item.id === task.bankId);
    if (!bank) return [];
    const progress = stats?.bankProgress.find((item) => item.bankId === bank.id);
    const target = Math.max(1, task.count);
    const done = Math.min(target, progress?.todayDoneCount || 0);
    return [{
      bank,
      target,
      done,
      remaining: Math.max(0, target - done),
      percent: Math.round((done / target) * 100),
    }];
  });
  const planRemaining = planRows.reduce((sum, row) => sum + row.remaining, 0);
  const planAllDone = planRows.length > 0 && planRemaining === 0;

  async function startPlan() {
    if (!planRemaining || planBusy) return;
    setPlanBusy(true);
    setCheckinError('');
    try {
      await onStartPlan(
        planRows
          .filter((row) => row.remaining > 0)
          .map((row) => ({ bankId: row.bank.id, count: row.remaining })),
      );
    } catch (nextError) {
      setCheckinError(nextError instanceof Error ? nextError.message : '无法开始今日计划');
    } finally {
      setPlanBusy(false);
    }
  }

  async function moveBank(dragId: string, targetId: string) {
    if (dragId === targetId) return;
    const from = banks.findIndex((bank) => bank.id === dragId);
    const to = banks.findIndex((bank) => bank.id === targetId);
    if (from < 0 || to < 0) return;
    const next = banks.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    try {
      await onReorderBanks(next);
    } catch {
      // 外层已显示错误提示，保留原顺序。
    }
  }

  function openSuggestion() {
    if (hasWrong) {
      onOpenWrong();
      return;
    }
    if (suggestedBank) {
      onOpenBank(suggestedBank.id);
      return;
    }
    onManage();
  }

  async function checkin() {
    setCheckinBusy(true);
    setCheckinError('');
    try {
      await onCheckin();
    } catch (nextError) {
      setCheckinError(nextError instanceof Error ? nextError.message : '打卡失败');
    } finally {
      setCheckinBusy(false);
    }
  }

  return (
    <section className="page hall-page">
      <div className="page-head">
        <div>
          <h1>题库大厅</h1>
          <p className="page-sub">从题库开始练习，错题、收藏与学习记录会自动保存到当前账号。</p>
        </div>
        <div className="head-actions">
          <button className="ghost" onClick={onManage}>
            <Icon name="sliders" className="sm" />
            管理题库
          </button>
          <button className="primary" onClick={onManage}>
            <Icon name="plus" className="sm" />
            新建题库
          </button>
        </div>
      </div>

      <ErrorBar message={checkinError} onClose={() => setCheckinError('')} />

      <div className="stat-cards">
        <div className="stat-card stat-summary-card">
          <span>题库总数</span>
          <strong>{banks.length}</strong>
          <div className="stat-card-detail">
            <small>{subjects.slice(0, 3).join(' · ') || '尚未导入题库'}</small>
            <div className="stat-extra-row"><span>平均每库</span><b>{averageQuestions} 题</b></div>
            <div className="stat-extra-row"><span>有题 / 空库</span><b>{nonEmptyBanks.length} / {banks.length - nonEmptyBanks.length}</b></div>
          </div>
        </div>
        <div className="stat-card stat-summary-card">
          <span>题目总数</span>
          <strong>{totalQuestions}</strong>
          <div className="stat-card-detail">
            <small>
              {sortedFormats.length
                ? `题型：${sortedFormats.map((format) => FORMAT_LABEL[format] || format).join('、')}`
                : '题型：暂无'}
            </small>
            <div className="stat-extra-row"><span>单库最多</span><b>{maxBankQuestions} 题</b></div>
            <div className="stat-extra-row"><span>单库最少</span><b>{minBankQuestions} 题</b></div>
          </div>
        </div>
        <div className="stat-card stat-summary-card">
          <span>已练 / 正确率</span>
          <div className="stat-pair-value">
            <strong>{stats?.totals.done ?? 0}</strong>
            <span>/</span>
            <b>{stats?.totals.accuracy ?? 0}%</b>
          </div>
          <div className="stat-card-detail">
            <small>累计作答 {stats?.totals.answered ?? 0} 次</small>
            <div className="stat-progress-block">
              <div className="stat-extra-row"><span>完成度 {completion}%</span><b>{stats?.totals.done ?? 0} / {totalQuestions} 题</b></div>
              <div className="thin-progress"><i style={{ width: `${completion}%` }} /></div>
            </div>
            <div className="stat-extra-row">
              <span>错题 {stats?.totals.wrong ?? 0}</span>
              <b>收藏 {stats?.totals.favorites ?? 0}</b>
            </div>
          </div>
        </div>
        <div className="stat-card plan-card">
          <div className="plan-head">
            <div className="plan-head-main">
              <div className="plan-title">今日安排</div>
              <button className="plan-settings-link" type="button" onClick={() => setPlanOpen(true)}>
                设置计划
              </button>
            </div>
            <div className="plan-streak">
              {stats?.streak ? `连续 ${stats.streak} 天` : '今日未打卡'}
            </div>
          </div>
          {planRows.length ? (
            <div className="plan-list">
              {planRows.map((row) => (
                <div className="plan-row" key={row.bank.id}>
                  <div className="plan-row-head">
                    <div className="plan-name" title={row.bank.name}>{row.bank.name}</div>
                    <div className="plan-count">{row.done}/{row.target} 题</div>
                  </div>
                  <div className="plan-bar">
                    <i style={{ width: `${row.percent}%` }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="plan-empty">
              {dailyPlan.length ? '计划中的题库已被移除' : '还没有设置每日任务'}
            </div>
          )}
          <div className="plan-actions">
            <button
              className="primary plan-start"
              onClick={() => void startPlan()}
              disabled={!planRemaining || planBusy}
              title={planAllDone ? '今日计划已完成' : '按今日剩余任务开始练习'}
            >
              <Icon name={planAllDone ? 'checkCircle' : 'play'} className="sm" />
              {planBusy ? '正在准备…' : planAllDone ? '今日已完成' : '按计划开始'}
            </button>
            {checkedIn ? (
              <span className="plan-action-btn checked" title="今日已打卡">
                <Icon name="checkCircle" className="sm" />
              </span>
            ) : (
              <button
                className="plan-action-btn plan-checkin"
                type="button"
                onClick={() => void checkin()}
                disabled={checkinBusy}
                title="手动打卡"
              >
                <Icon name="target" className="sm" />
                {checkinBusy ? '打卡中…' : '打卡'}
              </button>
            )}
          </div>
        </div>
        <button
          type="button"
          className={`stat-card countdown-stat ${nearestCountdown ? '' : 'empty'}`}
          style={nearestCountdown ? { ['--countdown-accent' as string]: nearestCountdown.color } : undefined}
          onClick={() => (nearestCountdown ? setCountdownOpen(true) : onOpenCountdownSettings())}
          title={nearestCountdown?.note || (nearestCountdown ? '查看全部考试倒计时' : '去系统设置添加考试倒计时')}
        >
          <span>考试倒计时</span>
          {nearestCountdown ? (
            <>
              <strong>{countdownValueText(nearestCountdown, countdownIncludeExamDay)}</strong>
              <small className="countdown-name">{nearestCountdown.name}</small>
              <small className="countdown-date">{formatCountdownDate(nearestCountdown.examDate)}</small>
              <span className="countdown-more">
                {upcomingCountdowns.length > 1 ? `查看全部 ${upcomingCountdowns.length} 场` : '查看详情'}
                <Icon name="chevronRight" className="sm" />
              </span>
            </>
          ) : (
            <>
              <strong>{countdowns.length ? '暂无安排' : '未设置'}</strong>
              <small>{countdowns.length ? '所有考试均已结束' : '添加考试日期，开始倒计时'}</small>
              <span className="countdown-more">
                去系统设置
                <Icon name="chevronRight" className="sm" />
              </span>
            </>
          )}
        </button>
      </div>

      {savedSession ? (
        <div className="continue-banner">
          <div className="continue-icon">
            <Icon name="play" />
          </div>
          <div>
            <strong>继续上次答题</strong>
            <span>
              {savedSession.bankName || '练习'} · 第 {savedSession.index + 1} / {savedSession.ids.length} 题 · 已答 {Object.keys(savedSession.answers).length} 题
            </span>
          </div>
          <button className="accent-button" onClick={onContinue}>
            继续答题
          </button>
        </div>
      ) : null}

      <div className="quick-links">
        <button onClick={onOpenWrong}>
          <span className="quick-icon red">
            <Icon name="xCircle" />
          </span>
          <span>
            <strong>错题本</strong>
            <small>{stats?.totals.wrong || 0} 道待复习</small>
          </span>
          <Icon name="chevronRight" className="sm" />
        </button>
        <button onClick={onOpenFavorites}>
          <span className="quick-icon amber">
            <Icon name="star" />
          </span>
          <span>
            <strong>收藏夹</strong>
            <small>{stats?.totals.favorites || 0} 道已收藏</small>
          </span>
          <Icon name="chevronRight" className="sm" />
        </button>
        <button
          onClick={openSuggestion}
          title={hasWrong ? '打开错题本' : suggestedBank ? `打开「${suggestedBank.name}」` : '去题库管理'}
        >
          <span className="quick-icon green">
            <Icon name="target" />
          </span>
          <span>
            <strong>今日建议</strong>
            <small>
              {hasWrong
                ? '先复习错题，再开始新练习'
                : suggestedBank
                  ? `开始「${suggestedBank.name}」的练习`
                  : '先导入或新建一个题库'}
            </small>
          </span>
          <Icon name="chevronRight" className="sm" />
        </button>
      </div>

      {loading ? (
        <div className="empty-panel">正在读取题库…</div>
      ) : banks.length ? (
        <div className="bank-grid">
          {banks.map((bank) => {
            const bankStat = stats?.bankProgress.find((item) => item.bankId === bank.id);
            const percent = bank.questionCount
              ? Math.round(((bankStat?.doneCount || 0) / bank.questionCount) * 100)
              : 0;
            return (
              <button
                key={bank.id}
                className={`bank-card ${dragBankId === bank.id ? 'dragging' : ''} ${overBankId === bank.id ? 'drag-over' : ''}`}
                style={{ ['--bank-accent' as string]: bank.accent }}
                draggable
                onDragStart={(event) => {
                  setDragBankId(bank.id);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', bank.id);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setOverBankId(bank.id);
                }}
                onDragLeave={() => setOverBankId((current) => (current === bank.id ? null : current))}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragBankId) void moveBank(dragBankId, bank.id);
                  setDragBankId(null);
                  setOverBankId(null);
                }}
                onDragEnd={() => {
                  setDragBankId(null);
                  setOverBankId(null);
                }}
                onClick={() => onOpenBank(bank.id)}
                title="点击进入题库；拖动卡片可调整顺序"
              >
                <div className="bank-card-top">
                  <div className="bank-icon">
                    <Icon name="book" />
                  </div>
                  <div className="bank-card-title">
                    <h3>{bank.name}</h3>
                    <span>{[bank.module, bank.subject].filter(Boolean).join(' · ') || '未分类'}</span>
                  </div>
                  <div className="bank-card-accuracy">
                    {bankStat?.attemptCount ? (
                      <>
                        <span>正确率</span>
                        <b>{bankStat.accuracy}%</b>
                      </>
                    ) : (
                      <span>尚未练习</span>
                    )}
                  </div>
                  <span className="bank-drag-grip" aria-hidden="true">⋮⋮</span>
                </div>
                <p className="bank-desc" title={bank.description || '暂无描述'}>{bank.description || '暂无描述'}</p>
                <div className="format-row">
                  {bank.formats.length
                    ? bank.formats.slice(0, 4).map((format) => (
                        <span className={`format-badge format-${format}`} key={format}>
                          {FORMAT_LABEL[format] || format}
                        </span>
                      ))
                    : <span className="format-badge muted">空题库</span>}
                </div>
                <div className="bank-card-progress">
                  <div className="thin-progress">
                    <i style={{ width: `${percent}%` }} />
                  </div>
                  <div className="bank-card-stats">
                    <span>{bankStat?.doneCount || 0}/{bank.questionCount} 题</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="empty-panel">
          <div className="empty-icon">
            <Icon name="book" />
          </div>
          <h2>还没有题库</h2>
          <p>从 Schema v2 文件夹、ZIP、JSONL 或表格导入题库，也可以先新建一个空题库。</p>
          <button className="primary" onClick={onManage}>
            去题库管理
          </button>
        </div>
      )}

      {planOpen ? (
        <PlanSettings
          banks={banks}
          plan={dailyPlan}
          onSave={onSavePlan}
          onClose={() => setPlanOpen(false)}
        />
      ) : null}

      {countdownOpen ? (
        <Modal
          title="考试倒计时"
          subtitle={`共 ${upcomingCountdowns.length} 场考试`}
          onClose={() => setCountdownOpen(false)}
          footer={
            <>
              <button
                className="ghost"
                onClick={() => {
                  setCountdownOpen(false);
                  onOpenCountdownSettings();
                }}
              >
                去系统设置
              </button>
              <button className="primary" onClick={() => setCountdownOpen(false)}>
                关闭
              </button>
            </>
          }
        >
          <div className="countdown-list">
            {upcomingCountdowns.map((countdown) => (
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
              </div>
            ))}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
