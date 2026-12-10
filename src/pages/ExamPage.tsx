import { useState } from 'react';
import type { Bank } from '../api';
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

export type ExamSelection = {
  bankId: string;
  count: number;
};

export function ExamPage({
  banks,
  onBack,
  onManage,
  onStart,
}: {
  banks: Bank[];
  onBack: () => void;
  onManage: () => void;
  onStart: (selections: ExamSelection[], minutes: number) => Promise<void>;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState('120');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  const availableBanks = banks.filter((bank) => bank.questionCount > 0);
  const selectedBanks = banks.filter((bank) => selectedIds.includes(bank.id));

  const maxCount = (bank: Bank) => Math.min(200, Math.max(0, bank.questionCount));

  function selectedCount(bank: Bank) {
    const raw = counts[bank.id] ?? String(Math.min(5, maxCount(bank)));
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return 0;
    return Math.min(maxCount(bank), Math.max(0, Math.trunc(parsed)));
  }

  const total = selectedBanks.reduce((sum, bank) => sum + selectedCount(bank), 0);
  const overLimit = total > 500;
  const duration = Math.min(300, Math.max(10, Number(minutes) || 120));

  function toggleBank(bank: Bank) {
    if (!bank.questionCount) return;
    setSelectedIds((current) => {
      if (current.includes(bank.id)) return current.filter((id) => id !== bank.id);
      return [...current, bank.id];
    });
    setCounts((current) => (
      current[bank.id] == null
        ? { ...current, [bank.id]: String(Math.min(5, maxCount(bank))) }
        : current
    ));
  }

  function selectAll() {
    setSelectedIds(availableBanks.map((bank) => bank.id));
    setCounts((current) => {
      const next = { ...current };
      availableBanks.forEach((bank) => {
        if (next[bank.id] == null) next[bank.id] = String(Math.min(5, maxCount(bank)));
      });
      return next;
    });
  }

  function clearAll() {
    setSelectedIds([]);
  }

  async function start() {
    if (!selectedBanks.length || total <= 0 || starting) return;
    if (total > 500) {
      setError('单次模拟考试最多 500 题，请减少各题库题量');
      return;
    }
    setStarting(true);
    setError('');
    try {
      await onStart(
        selectedBanks.map((bank) => ({ bankId: bank.id, count: selectedCount(bank) })),
        duration,
      );
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法开始模拟考试');
    } finally {
      setStarting(false);
    }
  }

  return (
    <section className="page exam-page">
      <div className="page-head exam-page-head">
        <div className="exam-head-main">
          <button className="ghost small" onClick={onBack}>
            <Icon name="chevronLeft" className="sm" />
            返回题库大厅
          </button>
          <div>
            <h1>模拟考试</h1>
            <p className="page-sub">跨题库自由组卷，按题库配比生成一套综合卷。</p>
          </div>
        </div>
      </div>

      <ErrorBar message={error} onClose={() => setError('')} />

      {banks.length ? (
        <div className="practice-setup-layout">
          <div className="practice-setup-main">
            <div className="practice-card-head">
              <div>
                <div className="eyebrow">跨题库组卷</div>
                <h2>选择题库与题量</h2>
              </div>
              <span className="badge green">综合卷</span>
            </div>

            <div className="exam-picker-head">
              <span className="setup-label">勾选题库</span>
              <div className="exam-picker-links">
                <button type="button" className="ghost small exam-link" onClick={selectAll}>全选</button>
                <button type="button" className="ghost small exam-link" onClick={clearAll}>清空</button>
              </div>
            </div>
            <div className="exam-pick-grid">
              {banks.map((bank) => {
                const active = selectedIds.includes(bank.id);
                return (
                  <label
                    key={bank.id}
                    className={`exam-pick ${active ? 'on' : ''} ${bank.questionCount ? '' : 'empty'}`}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      disabled={!bank.questionCount}
                      onChange={() => toggleBank(bank)}
                    />
                    <span>{bank.name}</span>
                    <small>{bank.questionCount} 题</small>
                  </label>
                );
              })}
            </div>

            <div className="setup-divider" />
            <span className="setup-label">各题库题量</span>
            {selectedBanks.length ? (
              <div className="exam-selected">
                {selectedBanks.map((bank) => {
                  const max = maxCount(bank);
                  return (
                    <div className="exam-row" key={bank.id}>
                      <div className="exam-row-main">
                        <strong>{bank.name}</strong>
                        <span>
                          {(bank.formats.length
                            ? bank.formats.map((format) => FORMAT_LABEL[format] || format)
                            : ['暂无题型']
                          ).join(' / ')}
                          {' · '}最多 {max} 题
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max={max}
                        value={counts[bank.id] ?? String(Math.min(5, max))}
                        onChange={(event) => setCounts((current) => ({ ...current, [bank.id]: event.target.value }))}
                        aria-label={`${bank.name}题量`}
                      />
                      <span className="exam-row-unit">题</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="exam-empty">尚未选择题库。勾选上方题库后，才会显示题量输入框。</div>
            )}

            <div className="exam-total">
              <span>已选 <b>{selectedBanks.length}</b> 个题库 · 预计总题量</span>
              <b>{total} 题</b>
            </div>

            <div className="setup-divider" />
            <span className="setup-label">考试设置</span>
            <div className="exam-settings">
              <label>
                <span>总时长（分钟）</span>
                <input
                  type="number"
                  min="10"
                  max="300"
                  value={minutes}
                  onChange={(event) => setMinutes(event.target.value)}
                />
              </label>
              <div>
                <span>交卷后</span>
                <div className="exam-fixed-value">统一判分</div>
              </div>
            </div>
            <p className="hint setup-foot-hint">主观题交卷后进入自评；客观题按标准答案自动判分。</p>
          </div>

          <aside className="setup-side">
            <div className="setup-summary">
              <div className="eyebrow">模考说明</div>
              <h2>跨题库综合卷</h2>
              <p className="setup-summary-desc">
                先勾选题库，再填写每个题库的题量；可跨题库组合一套完整试卷。
              </p>
              <dl>
                <div>
                  <dt>题量</dt>
                  <dd>{total} 题</dd>
                </div>
                <div>
                  <dt>时长</dt>
                  <dd>{duration} 分钟</dd>
                </div>
                <div>
                  <dt>判分</dt>
                  <dd>客观题自动 / 主观题自评</dd>
                </div>
              </dl>
              <button
                className="primary start-practice"
                onClick={() => void start()}
                disabled={!total || overLimit || starting}
              >
                <Icon name="play" className="sm" />
                {starting ? '正在组卷…' : '开始模考'}
              </button>
              {!total ? <p className="hint">勾选题库并填写题量后即可开始。</p> : null}
              {overLimit ? <p className="hint">单次最多 500 题，请减少题量。</p> : null}
            </div>
          </aside>
        </div>
      ) : (
        <div className="empty-panel">
          <div className="empty-icon">
            <Icon name="book" />
          </div>
          <h2>还没有题库</h2>
          <p>先导入或新建题库，才能进行模拟考试。</p>
          <button className="primary" onClick={onManage}>去题库管理</button>
        </div>
      )}
    </section>
  );
}
