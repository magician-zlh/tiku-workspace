import { useMemo, useState } from 'react';
import type { HeatmapDay, Stats } from '../api';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';

function isoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function heatLevel(day?: HeatmapDay): number {
  if (!day) return 0;
  if (day.answered >= 20) return 4;
  if (day.answered >= 10) return 3;
  if (day.answered >= 5) return 2;
  if (day.answered > 0 || day.checkedIn) return 1;
  return 0;
}

export function StatsPage({
  stats,
  onCheckin,
  onOpenBank,
  onOpenWrong,
  onOpenFavorites,
}: {
  stats: Stats | null;
  onCheckin: () => Promise<void>;
  onOpenBank: (id: string) => void;
  onOpenWrong: () => void;
  onOpenFavorites: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hover, setHover] = useState<{ date: string; day?: HeatmapDay; x: number; y: number } | null>(null);

  const heat = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const earliest = new Date(today);
    earliest.setDate(today.getDate() - 364);
    let start = earliest;
    if (stats?.usedSince) {
      const used = new Date(`${stats.usedSince}T00:00:00`);
      if (!Number.isNaN(used.getTime()) && used > start && used <= today) start = used;
    }
    start.setHours(0, 0, 0, 0);
    const days: Date[] = [];
    const cursor = new Date(start);
    while (cursor <= today) {
      days.push(new Date(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    const output: Date[][] = [];
    for (let index = 0; index < days.length; index += 7) {
      output.push(days.slice(index, index + 7));
    }
    return { weeks: output, dayCount: days.length };
  }, [stats?.usedSince]);
  const weeks = heat.weeks;

  const dayMap = useMemo(() => {
    const map = new Map<string, HeatmapDay>();
    stats?.heatmap.forEach((day) => map.set(day.date, day));
    return map;
  }, [stats]);

  async function checkin() {
    setBusy(true);
    setError('');
    try {
      await onCheckin();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '打卡失败');
    } finally {
      setBusy(false);
    }
  }

  if (!stats) return <div className="empty-panel">正在统计学习数据…</div>;

  const goalProgress = stats.today.goal
    ? Math.min(100, Math.round((stats.today.answered / stats.today.goal) * 100))
    : 0;

  return (
    <section className="page stats-page">
      <div className="page-head">
        <div>
          <h1>学习统计</h1>
          <p className="page-sub">记录来自本机题库；打卡数据按账号独立保存。</p>
        </div>
        <div className="head-actions">
          {stats.today.checkedIn ? (
            <span className="status-pill active">
              <Icon name="checkCircle" className="sm" />
              今日已打卡
            </span>
          ) : (
            <button className="primary" onClick={() => void checkin()} disabled={busy}>
              <Icon name="calendar" className="sm" />
              {busy ? '正在打卡…' : '今日打卡'}
            </button>
          )}
        </div>
      </div>

      <ErrorBar message={error} onClose={() => setError('')} />

      <div className="stats-layout">
        <div className="stats-main">
          <div className="stats-cards">
            <div className="stats-card">
              <span>题库 / 题目</span>
              <strong>{stats.totals.banks} / {stats.totals.questions}</strong>
              <small>当前账号可用</small>
            </div>
            <div className="stats-card">
              <span>已练题目</span>
              <strong>{stats.totals.done}</strong>
              <small>累计作答 {stats.totals.answered} 次</small>
            </div>
            <div className="stats-card">
              <span>总正确率</span>
              <strong>{stats.totals.accuracy}%</strong>
              <small>{stats.totals.correct} / {stats.totals.answered}</small>
            </div>
            <div className="stats-card">
              <span>连续打卡</span>
              <strong>{stats.streak} 天</strong>
              <small>错题 {stats.totals.wrong} · 收藏 {stats.totals.favorites}</small>
            </div>
          </div>

          <div className="stats-panel">
            <div className="panel-head">
              <div>
                <h2>学习热力图</h2>
                <p>
                  {heat.dayCount >= 365
                    ? '最近 365 天作答与打卡情况'
                    : `自 ${stats.usedSince} 首次使用起 · 共 ${heat.dayCount} 天`}
                </p>
              </div>
              <div className="heat-legend">
                <span>少</span>
                {[0, 1, 2, 3, 4].map((level) => (
                  <i key={level} className={`heat-cell level-${level}`} />
                ))}
                <span>多</span>
              </div>
            </div>
            <div className="heatmap-wrap">
              <div className="heatmap" style={{ gridTemplateColumns: `repeat(${weeks.length}, 11px)` }}>
                {weeks.flatMap((week) =>
                  week.map((date) => {
                    const key = isoDate(date);
                    const day = dayMap.get(key);
                    const active = date <= new Date();
                    return (
                      <i
                        key={key}
                        className={`heat-cell level-${active ? heatLevel(day) : 'empty'} ${date > new Date() ? 'future' : ''}`}
                        title={`${key} · ${day?.answered || 0} 题${day?.checkedIn ? ' · 已打卡' : ''}`}
                        onMouseEnter={(event) =>
                          setHover({ date: key, day, x: event.clientX, y: event.clientY })
                        }
                        onMouseLeave={() => setHover(null)}
                      />
                    );
                  }),
                )}
              </div>
            </div>
            <div className="heat-footer">
              <span>今日 {stats.today.answered} 题 · 正确率 {stats.today.accuracy}%</span>
              <span>学习 {stats.today.minutes} 分钟</span>
            </div>
            {heat.dayCount < 30 ? (
              <p className="hint heat-start-hint">热力图从首次使用日开始累积，最多展示 365 天。</p>
            ) : null}
          </div>

          <div className="stats-panel">
            <div className="panel-head">
              <div>
                <h2>题库进度</h2>
                <p>大字与进度条为完成率，小字为正确率</p>
              </div>
              <span className="badge">{stats.bankProgress.length} 个题库</span>
            </div>
            <div className="bank-progress-list">
              {stats.bankProgress.map((bank) => {
                const percent = bank.questionCount ? Math.round((bank.doneCount / bank.questionCount) * 100) : 0;
                return (
                  <button className="bank-progress-row" key={bank.bankId} onClick={() => onOpenBank(bank.bankId)}>
                    <span className="bank-dot" style={{ background: bank.accent }} />
                    <div className="bp-main">
                      <div className="bp-title">
                        <strong>{bank.name}</strong>
                        <span>{bank.doneCount} / {bank.questionCount} 题</span>
                      </div>
                      <div className="thin-progress">
                        <i style={{ width: `${percent}%` }} />
                      </div>
                    </div>
                    <div className="bp-side">
                      <strong>{percent}%</strong>
                      <span>
                        正确率 {bank.accuracy}%{bank.wrongCount ? ` · 错 ${bank.wrongCount}` : ''}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <aside className="stats-side">
          <div className="today-card">
            <div className="today-ring" style={{ ['--progress' as string]: `${goalProgress * 3.6}deg` }}>
              <div>
                <strong>{stats.today.answered}</strong>
                <span>/ {stats.today.goal} 题</span>
              </div>
            </div>
            <h3>今日目标</h3>
            <p>
              {stats.today.checkedIn
                ? `已打卡 · ${stats.today.source === 'manual' ? '手动' : '自动'}记录`
                : stats.today.answered >= stats.today.goal
                  ? '目标已完成，正在等待打卡记录'
                  : '完成目标后可自动打卡，也可以手动打卡'}
            </p>
            {stats.today.checkedIn ? (
              <div className="today-badge">
                <Icon name="checkCircle" className="sm" />
                今日已打卡
              </div>
            ) : (
              <button className="ghost" onClick={() => void checkin()} disabled={busy}>
                手动打卡
              </button>
            )}
          </div>
          <div className="stats-side-card">
            <h3>需要关注</h3>
            <button onClick={onOpenWrong} disabled={!stats.totals.wrong}>
              <span><Icon name="xCircle" className="sm" />错题</span>
              <strong>{stats.totals.wrong}</strong>
            </button>
            <button onClick={onOpenFavorites} disabled={!stats.totals.favorites}>
              <span><Icon name="star" className="sm" />收藏</span>
              <strong>{stats.totals.favorites}</strong>
            </button>
          </div>
        </aside>
      </div>

      {hover ? (
        <div className="heat-tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <strong>{hover.date}</strong>
          <span>{hover.day?.answered || 0} 题 · 正确率 {hover.day?.accuracy ?? (hover.day?.answered ? Math.round(((hover.day?.correct || 0) / hover.day.answered) * 100) : 0)}%</span>
          <span>{hover.day?.checkedIn ? '已打卡' : '未打卡'} · 学习 {hover.day?.minutes || 0} 分钟</span>
        </div>
      ) : null}
    </section>
  );
}
