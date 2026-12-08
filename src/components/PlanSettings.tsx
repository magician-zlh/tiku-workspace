import { useState } from 'react';
import type { Bank, DailyPlanTask } from '../api';
import { Icon } from '../Icon';
import { Modal } from './Modal';

const MAX_TASKS = 4;

export function PlanSettings({
  banks,
  plan,
  onSave,
  onClose,
}: {
  banks: Bank[];
  plan: DailyPlanTask[];
  onSave: (plan: DailyPlanTask[]) => Promise<void>;
  onClose: () => void;
}) {
  const usableBanks = banks.filter((bank) => bank.questionCount > 0);
  const [tasks, setTasks] = useState<DailyPlanTask[]>(() => {
    const initial = plan
      .filter((task) => banks.some((bank) => bank.id === task.bankId))
      .slice(0, MAX_TASKS)
      .map((task) => ({ ...task }));
    if (initial.length) return initial;
    const first = usableBanks[0];
    return first ? [{ bankId: first.id, count: Math.min(10, first.questionCount) }] : [];
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const usedIds = new Set(tasks.map((task) => task.bankId));

  function bankOf(id: string) {
    return banks.find((bank) => bank.id === id) || null;
  }

  function updateTask(index: number, patch: Partial<DailyPlanTask>) {
    setTasks((current) => current.map((task, taskIndex) => (
      taskIndex === index ? { ...task, ...patch } : task
    )));
  }

  function addTask() {
    if (tasks.length >= MAX_TASKS) return;
    const next = usableBanks.find((bank) => !usedIds.has(bank.id));
    if (!next) return;
    setTasks((current) => [...current, { bankId: next.id, count: Math.min(10, next.questionCount) }]);
  }

  function removeTask(index: number) {
    setTasks((current) => current.filter((_, taskIndex) => taskIndex !== index));
  }

  async function save() {
    const valid = tasks.filter((task) => task.bankId);
    if (valid.length !== tasks.length) {
      setError('请为每一项选择题库');
      return;
    }
    if (valid.some((task) => !Number.isFinite(task.count) || task.count <= 0)) {
      setError('每日题量需要大于 0');
      return;
    }
    if (new Set(valid.map((task) => task.bankId)).size !== valid.length) {
      setError('同一个题库只能设置一项');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(valid.map((task) => {
        const max = bankOf(task.bankId)?.questionCount || task.count;
        return { bankId: task.bankId, count: Math.min(max, Math.max(1, Math.round(task.count))) };
      }));
      onClose();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存学习计划失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="每日学习计划"
      subtitle="设置每天要完成的题库和题量；按计划开始时会练习尚未完成的部分。"
      onClose={onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={saving}>取消</button>
          <button className="primary" type="button" onClick={() => void save()} disabled={saving}>
            {saving ? '正在保存…' : '保存计划'}
          </button>
        </>
      }
    >
      <div className="plan-editor">
        {tasks.length ? (
          <div className="plan-editor-list">
            {tasks.map((task, index) => {
              const bank = bankOf(task.bankId);
              const max = Math.max(1, bank?.questionCount || 1);
              return (
                <div className="plan-editor-row" key={`${task.bankId}-${index}`}>
                  <label>
                    <span>题库</span>
                    <select
                      value={task.bankId}
                      onChange={(event) => {
                        const nextBank = bankOf(event.target.value);
                        updateTask(index, {
                          bankId: event.target.value,
                          count: Math.min(task.count || 1, nextBank?.questionCount || 1),
                        });
                      }}
                    >
                      <option value="">选择题库</option>
                      {banks.map((item) => (
                        <option
                          key={item.id}
                          value={item.id}
                          disabled={!item.questionCount || (usedIds.has(item.id) && item.id !== task.bankId)}
                        >
                          {item.name}（{item.questionCount} 题）
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>每日题量</span>
                    <input
                      type="number"
                      min="1"
                      max={max}
                      value={task.count || ''}
                      onChange={(event) => updateTask(index, { count: Number(event.target.value) })}
                      aria-label={`${bank?.name || '题库'}每日题量`}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-button plan-editor-remove"
                    onClick={() => removeTask(index)}
                    aria-label="移除这项任务"
                    title="移除这项任务"
                  >
                    <Icon name="trash" className="sm" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="plan-editor-empty">
            <Icon name="calendar" />
            <span>还没有设置任务，点击下方按钮添加。</span>
          </div>
        )}

        <div className="plan-editor-actions">
          <button
            type="button"
            className="ghost small"
            onClick={addTask}
            disabled={tasks.length >= MAX_TASKS || usableBanks.length <= usedIds.size}
          >
            <Icon name="plus" className="sm" />
            添加任务
          </button>
          <span className="hint">最多 {MAX_TASKS} 项</span>
          {tasks.length ? (
            <button type="button" className="ghost small danger" onClick={() => setTasks([])}>
              清空计划
            </button>
          ) : null}
        </div>

        {error ? <p className="error-text plan-editor-error">{error}</p> : null}
      </div>
    </Modal>
  );
}
