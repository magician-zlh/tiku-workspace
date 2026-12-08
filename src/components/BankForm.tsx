import { useState } from 'react';
import { bankApi, type Bank, type BankInput } from '../api';
import { Modal } from './Modal';
import { ErrorBar } from './ErrorBar';

export function BankForm({
  bank,
  onSaved,
  onClose,
}: {
  bank?: Bank | null;
  onSaved: (bank: Bank) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<BankInput>({
    name: bank?.name || '',
    subject: bank?.subject || '',
    module: bank?.module || '',
    description: bank?.description || '',
    prefix: bank?.prefix || '',
    accent: bank?.accent || '#8f3b2c',
    icon: bank?.icon || 'book',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = bank ? await bankApi.update(bank.id, form) : await bankApi.create(form);
      onSaved(result.bank);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={bank ? '编辑题库信息' : '新建题库'}
      subtitle={bank ? `${bank.questionCount} 道题 · 不会改动题目内容` : '创建后即可在编辑器里添加题目'}
      onClose={onClose}
      footer={
        <>
          <button className="ghost" onClick={onClose}>
            取消
          </button>
          <button className="primary" form="bank-form" disabled={busy}>
            {busy ? '正在保存…' : '保存'}
          </button>
        </>
      }
    >
      <form id="bank-form" className="form-grid" onSubmit={submit}>
        <label>
          <span>题库名称</span>
          <input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </label>
        <label>
          <span>学科</span>
          <input
            value={form.subject}
            onChange={(event) => setForm({ ...form, subject: event.target.value })}
            placeholder="如 行测 / 法律 / 通用"
          />
        </label>
        <label>
          <span>模块</span>
          <input value={form.module} onChange={(event) => setForm({ ...form, module: event.target.value })} />
        </label>
        <label>
          <span>题号前缀</span>
          <input
            value={form.prefix}
            onChange={(event) => setForm({ ...form, prefix: event.target.value.toUpperCase() })}
            placeholder="如 YY"
          />
        </label>
        <label>
          <span>封面色</span>
          <div className="color-field">
            <input
              type="color"
              value={form.accent}
              onChange={(event) => setForm({ ...form, accent: event.target.value })}
            />
            <span>{form.accent}</span>
          </div>
        </label>
        <label className="full">
          <span>描述</span>
          <textarea
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            rows={3}
          />
        </label>
        <ErrorBar message={error} onClose={() => setError('')} className="full" />
      </form>
    </Modal>
  );
}
