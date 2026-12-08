import { useEffect, useMemo, useState } from 'react';
import { bankApi, type Bank, type Material, type Question } from '../api';
import { BankForm } from '../components/BankForm';
import { QuestionForm } from '../components/QuestionForm';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';
import { RichText } from '../components/RichText';

function questionThumb(question: Question): string | null {
  return question.images?.[0]?.src || question.options.flatMap((option) => option.images || [])[0]?.src || null;
}

const FORMAT_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

export function BankEditor({
  bankId,
  onBack,
  onBanksChanged,
}: {
  bankId: string;
  onBack: () => void;
  onBanksChanged: () => Promise<void>;
}) {
  const [bank, setBank] = useState<Bank | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editBank, setEditBank] = useState(false);
  const [questionForm, setQuestionForm] = useState<{ question: Question | null } | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setQuery('');
    void load();
  }, [bankId]);

  const searchTerm = query.trim().toLowerCase();
  const filteredQuestions = useMemo(() => {
    if (!searchTerm) return questions;
    return questions.filter((question) => {
      const haystack = [
        question.externalId,
        question.stem,
        question.type,
        question.chapter,
        question.section || '',
        question.point || '',
        FORMAT_LABEL[question.format] || question.format,
        ...question.tags,
        ...question.options.map((option) => option.text),
        question.analysis,
        question.referenceAnswer || '',
      ]
        .join('\n')
        .toLowerCase();
      return haystack.includes(searchTerm);
    });
  }, [questions, searchTerm]);
  const questionOrder = useMemo(
    () => new Map(questions.map((question, index) => [question.id, index])),
    [questions],
  );

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await bankApi.get(bankId);
      setBank(result.bank);
      setQuestions(result.questions);
      setMaterials(result.materials);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '读取题库失败');
    } finally {
      setLoading(false);
    }
  }

  async function removeQuestion(question: Question) {
    if (!window.confirm(`删除题目「${question.externalId}」？`)) return;
    try {
      await bankApi.removeQuestion(question.id);
      await load();
      await onBanksChanged();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除题目失败');
    }
  }

  async function reorderTo(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= questions.length || to >= questions.length) return;
    const next = questions.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setQuestions(next);
    setDragIndex(null);
    setDragOver(null);
    try {
      await bankApi.reorder(bankId, next.map((item) => item.id));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存顺序失败');
      await load();
    }
  }

  function move(index: number, direction: number) {
    void reorderTo(index, index + direction);
  }

  if (loading) {
    return <div className="empty-panel">正在读取题库…</div>;
  }

  if (!bank) {
    return (
      <div className="empty-panel">
        <h2>题库不存在</h2>
        <p>{error || '该题库可能已被移除。'}</p>
        <button className="primary" onClick={onBack}>
          返回题库管理
        </button>
      </div>
    );
  }

  return (
    <section className="page">
      <div className="editor-head">
        <button className="ghost small" onClick={onBack}>
          <Icon name="chevronLeft" className="sm" />
          返回
        </button>
        <div className="editor-title">
          <div className="bank-dot" style={{ background: bank.accent }} />
          <div>
            <h1>{bank.name}</h1>
            <p>
              {[bank.module, bank.subject].filter(Boolean).join(' · ') || '未分类'} · {questions.length} 题
            </p>
          </div>
        </div>
        {questions.length ? (
          <div className="editor-search-bar" title={searchTerm ? '搜索状态下暂停拖动排序' : undefined}>
            <div className="editor-search-box">
              <Icon name="search" className="sm" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setQuery('');
                }}
                placeholder="搜索题号、题干、题型、章节或选项内容…"
                aria-label="搜索题目"
                autoComplete="off"
              />
              {query ? (
                <button
                  type="button"
                  className="editor-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="清除搜索"
                >
                  <Icon name="close" className="sm" />
                </button>
              ) : null}
            </div>
            <span className="editor-search-count">
              {searchTerm ? `找到 ${filteredQuestions.length} / ${questions.length} 题` : `共 ${questions.length} 题`}
            </span>
          </div>
        ) : null}
        <div className="head-actions">
          <button className="ghost" onClick={() => setEditBank(true)}>
            <Icon name="edit" className="sm" />
            编辑信息
          </button>
          <button className="primary" onClick={() => setQuestionForm({ question: null })}>
            <Icon name="plus" className="sm" />
            新增题目
          </button>
        </div>
      </div>

      <ErrorBar message={error} onClose={() => setError('')} />

      {filteredQuestions.length ? (
        <div className="question-list">
          {filteredQuestions.map((question) => {
            const index = questionOrder.get(question.id) ?? 0;
            return (
              <div
                className={`question-row ${dragIndex === index ? 'dragging' : ''} ${dragOver === index ? 'drag-over' : ''}`}
                key={question.id}
                draggable={!searchTerm}
                onDragStart={(event) => {
                  if (searchTerm) return;
                  setDragIndex(index);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', question.id);
                }}
                onDragOver={(event) => {
                  if (searchTerm) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDragOver(index);
                }}
                onDragLeave={() => setDragOver((current) => (current === index ? null : current))}
                onDrop={(event) => {
                  event.preventDefault();
                  if (searchTerm || dragIndex == null) return;
                  void reorderTo(dragIndex, index);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOver(null);
                }}
              >
                <div className="question-order" title={searchTerm ? '搜索状态下暂停拖动排序' : '拖动整行调整顺序'}>
                  <button
                    className="icon-button"
                    onClick={() => void move(index, -1)}
                    disabled={Boolean(searchTerm) || index === 0}
                    aria-label="上移"
                  >
                    <Icon name="arrowUp" className="sm" />
                  </button>
                  <span>{index + 1}</span>
                  <button
                    className="icon-button"
                    onClick={() => void move(index, 1)}
                    disabled={Boolean(searchTerm) || index === questions.length - 1}
                    aria-label="下移"
                  >
                    <Icon name="arrowDown" className="sm" />
                  </button>
                </div>
                {questionThumb(question) ? (
                  <img className="question-thumb" src={questionThumb(question) || ''} alt="" loading="lazy" />
                ) : null}
                <div className="question-main">
                  <div className="question-top">
                    <span className={`format-badge format-${question.format}`}>{FORMAT_LABEL[question.format] || question.format}</span>
                    <span className="id-chip">{question.externalId}</span>
                    <span className="question-type">{question.type}</span>
                    <span className="question-chapter">{question.chapter}</span>
                    {question.attemptCount ? <span className="done-badge">已做</span> : null}
                  </div>
                  <p><RichText text={question.stem || '（无题干）'} /></p>
                </div>
                <div className="question-actions">
                  <button className="ghost small" onClick={() => setQuestionForm({ question })}>
                    编辑
                  </button>
                  <button className="ghost small danger" onClick={() => void removeQuestion(question)}>
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : questions.length ? (
        <div className="empty-panel editor-search-empty">
          <div className="empty-icon">
            <Icon name="search" />
          </div>
          <h2>没有找到匹配题目</h2>
          <p>尝试更换题号、题干关键词、题型或章节。</p>
          <button className="ghost" onClick={() => setQuery('')}>
            清除搜索
          </button>
        </div>
      ) : (
        <div className="empty-panel">
          <div className="empty-icon">
            <Icon name="edit" />
          </div>
          <h2>题库还是空的</h2>
          <p>新增第一道题，支持单选、多选、判断、填空、匹配、排序与主观题。</p>
          <button className="primary" onClick={() => setQuestionForm({ question: null })}>
            新增题目
          </button>
        </div>
      )}

      {editBank ? (
        <BankForm
          bank={bank}
          onClose={() => setEditBank(false)}
          onSaved={async (saved) => {
            setBank(saved);
            setEditBank(false);
            await load();
            await onBanksChanged();
          }}
        />
      ) : null}

      {questionForm ? (
        <QuestionForm
          bank={bank}
          question={questionForm.question}
          material={
            questionForm.question?.materialId
              ? materials.find(
                  (material) =>
                    material.externalId === questionForm.question?.materialId &&
                    material.bankId === questionForm.question?.bankId,
                ) || null
              : null
          }
          onClose={() => setQuestionForm(null)}
          onSaved={async () => {
            setQuestionForm(null);
            await load();
            await onBanksChanged();
          }}
        />
      ) : null}
    </section>
  );
}
