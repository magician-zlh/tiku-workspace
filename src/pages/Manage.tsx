import { useEffect, useState } from 'react';
import { bankApi, type Bank } from '../api';
import { BankForm } from '../components/BankForm';
import { ImportDialog } from '../components/ImportDialog';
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

export function Manage({
  banks,
  onRefresh,
  onOpenEditor,
  onReorderBanks,
}: {
  banks: Bank[];
  onRefresh: () => Promise<void>;
  onOpenEditor: (id: string) => void;
  onReorderBanks: (next: Bank[]) => Promise<void>;
}) {
  const [form, setForm] = useState<{ bank: Bank | null } | null>(null);
  const [importing, setImporting] = useState<{ bank: Bank | null } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [sorting, setSorting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => banks.some((bank) => bank.id === id)));
  }, [banks]);

  const selectedBanks = banks.filter((bank) => selectedIds.includes(bank.id));
  const allSelected = banks.length > 0 && selectedIds.length === banks.length;

  function toggleSelected(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function toggleAll() {
    setSelectedIds(allSelected ? [] : banks.map((bank) => bank.id));
  }

  async function clearBank(bank: Bank) {
    const confirmed = window.confirm(
      `清空「${bank.name}」？\n题库本身会保留，但其中的题目、材料、图片和学习记录都会被删除，无法恢复。`,
    );
    if (!confirmed) return;
    setError('');
    try {
      await bankApi.clear(bank.id);
      await onRefresh();
      setNotice(`已清空「${bank.name}」的题目内容`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '清空题库失败');
    }
  }

  async function clearSelected() {
    if (!selectedBanks.length || batchBusy) return;
    const names = selectedBanks.map((bank) => bank.name).join('、');
    const confirmed = window.confirm(
      `清空所选的 ${selectedBanks.length} 个题库？\n${names}\n\n题库本身会保留，但题目、材料、图片和学习记录都会被删除，无法恢复。`,
    );
    if (!confirmed) return;
    setBatchBusy(true);
    setError('');
    try {
      const result = await bankApi.batchClear(selectedIds);
      setSelectedIds([]);
      await onRefresh();
      setNotice(`已清空 ${result.count} 个题库的题目内容`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '批量清空题库失败');
    } finally {
      setBatchBusy(false);
    }
  }

  async function removeSelected() {
    if (!selectedBanks.length || batchBusy) return;
    const names = selectedBanks.map((bank) => bank.name).join('、');
    const confirmed = window.confirm(
      `彻底删除所选的 ${selectedBanks.length} 个题库？\n${names}\n\n题库、题目、图片、错题、收藏和本库答题记录都会被清除，无法恢复。`,
    );
    if (!confirmed) return;
    setBatchBusy(true);
    setError('');
    try {
      const result = await bankApi.batchRemove(selectedIds);
      setSelectedIds([]);
      await onRefresh();
      setNotice(`已删除 ${result.count} 个题库`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '批量删除题库失败');
    } finally {
      setBatchBusy(false);
    }
  }

  async function remove(bank: Bank) {
    if (!window.confirm(`彻底删除「${bank.name}」？\n题库、题目、图片、错题、收藏和本库答题记录都会被清除，无法恢复。`)) return;
    try {
      await bankApi.remove(bank.id);
      await onRefresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除题库失败');
    }
  }

  async function resetProgress(bank: Bank) {
    const confirmed = window.confirm(
      `重置「${bank.name}」的练习进度？\n完成度、正确率、已做标签、最近练习和未完成答题都会清除；错题、收藏、笔记保留。`,
    );
    if (!confirmed) return;
    setError('');
    try {
      await bankApi.resetProgress(bank.id);
      await onRefresh();
      setNotice(`已重置「${bank.name}」的练习进度`);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '重置题库进度失败');
    }
  }

  async function moveBank(index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= banks.length) return;
    const next = banks.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setError('');
    try {
      await onReorderBanks(next);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '调整题库顺序失败');
    }
  }

  return (
    <section className="page manage-page">
      <div className="manage-sticky">
      <div className="page-head">
        <div>
          <h1>题库管理</h1>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className={`ghost manage-sort-toggle ${sorting ? 'active' : ''}`}
            onClick={() => setSorting((value) => !value)}
            aria-pressed={sorting}
          >
            <Icon name={sorting ? 'check' : 'arrowUp'} className="sm" />
            {sorting ? '完成排序' : '调整顺序'}
          </button>
          <a className="ghost template-link" href="/api/templates/package" download>
            <Icon name="layers" className="sm" />
            模板包
          </a>
          <button className="ghost" onClick={() => setImporting({ bank: null })}>
            <Icon name="upload" className="sm" />
            导入题库
          </button>
          <button className="primary" onClick={() => setForm({ bank: null })}>
            <Icon name="plus" className="sm" />
            新建题库
          </button>
        </div>
      </div>

      <div className="notice-bar">
        支持文件夹、ZIP、JSONL / JSON、Excel / CSV 导入；同名题库自动追加，重复题目跳过，图片随题库一起入库。
      </div>

      {banks.length ? (
        <div className="manage-batch-bar">
          <label className="manage-check-label">
            <input type="checkbox" className="manage-check" checked={allSelected} onChange={toggleAll} />
            全选
          </label>
          <span className="manage-batch-count">已选 {selectedIds.length} / {banks.length} 个题库</span>
          <div className="manage-batch-actions">
            <button
              type="button"
              className="ghost small"
              onClick={() => void clearSelected()}
              disabled={!selectedIds.length || batchBusy}
            >
              清空所选题库
            </button>
            <button
              type="button"
              className="ghost small danger"
              onClick={() => void removeSelected()}
              disabled={!selectedIds.length || batchBusy}
            >
              删除所选题库
            </button>
          </div>
        </div>
      ) : null}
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

      <div className="manage-scroll">
      {banks.length ? (
        <div className="manage-list">
          {banks.map((bank, index) => (
            <div className={`manage-row ${sorting ? 'sorting' : ''}`} key={bank.id}>
              {sorting ? (
                <div className="manage-order" title="调整题库顺序">
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void moveBank(index, -1)}
                    disabled={index === 0}
                    aria-label="上移题库"
                  >
                    <Icon name="arrowUp" className="sm" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void moveBank(index, 1)}
                    disabled={index === banks.length - 1}
                    aria-label="下移题库"
                  >
                    <Icon name="arrowDown" className="sm" />
                  </button>
                </div>
              ) : null}
              <div className="manage-main">
                <div className="manage-title">
                  <input
                    type="checkbox"
                    className="manage-check"
                    checked={selectedIds.includes(bank.id)}
                    onChange={() => toggleSelected(bank.id)}
                    aria-label={`选择题库 ${bank.name}`}
                  />
                  <span className="bank-dot" style={{ background: bank.accent }} />
                  <strong>{bank.name}</strong>
                  <span className="count-pill">{bank.questionCount} 题</span>
                </div>
                <p>{[bank.module, bank.subject].filter(Boolean).join(' · ') || '未分类'}</p>
                <div className="format-row">
                  {bank.formats.length
                    ? bank.formats.map((format) => (
                        <span className={`format-badge format-${format}`} key={format}>
                          {FORMAT_LABEL[format] || format}
                        </span>
                      ))
                    : <span className="format-badge muted">空题库</span>}
                </div>
              </div>
              <div className="manage-actions">
                <button className="ghost small" onClick={() => onOpenEditor(bank.id)}>
                  编辑题目
                </button>
                <button className="ghost small" onClick={() => setImporting({ bank })}>
                  追加题目
                </button>
                <button className="ghost small" onClick={() => setForm({ bank })}>
                  编辑信息
                </button>
                <button className="ghost small" onClick={() => void resetProgress(bank)}>
                  重置进度
                </button>
                <button className="ghost small danger" onClick={() => void clearBank(bank)}>
                  清空题库
                </button>
                <button className="ghost small danger" onClick={() => void remove(bank)}>
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-panel">
          <div className="empty-icon">
            <Icon name="sliders" />
          </div>
          <h2>题库为空</h2>
          <p>先新建一个题库，再进入编辑器添加各类题目。</p>
          <button className="primary" onClick={() => setForm({ bank: null })}>
            新建第一个题库
          </button>
        </div>
      )}
      </div>

      {form ? (
        <BankForm
          bank={form.bank}
          onClose={() => setForm(null)}
          onSaved={async (saved) => {
            const created = !form.bank;
            setForm(null);
            await onRefresh();
            if (created) onOpenEditor(saved.id);
          }}
        />
      ) : null}

      {importing ? (
        <ImportDialog
          bank={importing.bank}
          onClose={() => setImporting(null)}
          onDone={async (result) => {
            setImporting(null);
            setNotice(
              result.createdBanks
                ? `已导入 ${result.createdBanks} 个题库、${result.imported} 题${result.duplicates ? `，跳过 ${result.duplicates} 道重复题` : ''}。`
                : `已追加 ${result.appended} 题${result.duplicates ? `，跳过 ${result.duplicates} 道重复题` : ''}。`,
            );
            await onRefresh();
            if (result.firstBankId) onOpenEditor(result.firstBankId);
          }}
        />
      ) : null}
    </section>
  );
}
