import { useEffect, useMemo, useState } from 'react';
import { practiceApi, type PracticeQuestion, type PracticeScope } from '../api';
import { QuestionDetail } from '../components/QuestionDetail';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';
import { FORMAT_LABEL } from '../quiz';
import { RichText } from '../components/RichText';

export function ReviewList({
  kind,
  onStart,
}: {
  kind: 'wrong' | 'favorites';
  onStart: (scope: PracticeScope, limit: number) => Promise<void>;
}) {
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<PracticeQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [query, setQuery] = useState('');
  const title = kind === 'wrong' ? '错题本' : '收藏夹';
  const scope: PracticeScope = kind === 'wrong' ? 'wrong' : 'favorites';
  const removeKind = kind === 'wrong' ? 'wrong' : 'favorite';

  useEffect(() => {
    setQuery('');
    void load();
  }, [kind]);

  async function load() {
    setLoading(true);
    setError('');
    setSelected(new Set());
    try {
      const result = await practiceApi.questions({ scope, limit: 200, order: 'sequence' });
      setQuestions(result.questions);
      setTotal(result.total);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : `读取${title}失败`);
    } finally {
      setLoading(false);
    }
  }

  const searchTerm = query.trim().toLowerCase();
  const filteredQuestions = useMemo(() => {
    if (!searchTerm) return questions;
    return questions.filter((question) => {
      const haystack = [
        question.bankName,
        question.externalId,
        question.stem,
        question.type,
        question.chapter,
        question.section || '',
        question.point || '',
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
  const allSelected = filteredQuestions.length > 0 && filteredQuestions.every((question) => selected.has(question.id));
  const selectedCount = selected.size;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(filteredQuestions.map((question) => question.id)));
  }

  async function remove(ids: string[]) {
    if (!ids.length) return;
    if (!window.confirm(`从${title}移除选中的 ${ids.length} 道题？`)) return;
    setBusy(true);
    setError('');
    try {
      await practiceApi.removeStates(ids, removeKind);
      await load();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '移除失败');
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!total) return;
    setBusy(true);
    setError('');
    try {
      await onStart(scope, Math.min(total, 200));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法开始练习');
    } finally {
      setBusy(false);
    }
  }

  async function exportMarkdown() {
    if (!total) return;
    setExportBusy(true);
    setError('');
    try {
      const blob = kind === 'wrong'
        ? await practiceApi.exportWrongMarkdown()
        : await practiceApi.exportFavoritesMarkdown();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const today = new Date();
      const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      link.href = url;
      link.download = `${title}-${stamp}.md`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '导出 Markdown 失败');
    } finally {
      setExportBusy(false);
    }
  }

  const subtitle = useMemo(
    () => (kind === 'wrong' ? '答错的题会自动收进这里，可批量移除或重练。' : '收藏的题目集中在这里，随时可以重新练习。'),
    [kind],
  );

  return (
    <section className="page review-page">
      <div className="review-sticky">
        <div className="page-head">
          <div>
            <h1>{title}</h1>
            <p className="page-sub">{subtitle}</p>
          </div>
          <div className="head-actions">
            {selectedCount ? (
              <button className="ghost danger" onClick={() => void remove([...selected])} disabled={busy}>
                <Icon name="trash" className="sm" />
                移除 {selectedCount} 题
              </button>
            ) : null}
            <button
              className="ghost"
              onClick={() => void exportMarkdown()}
              disabled={!total || busy || exportBusy}
              title={kind === 'wrong' ? '导出全部错题，选项前带复选框' : '导出全部收藏题目，选项前带复选框'}
            >
              <Icon name="download" className="sm" />
              {exportBusy ? '正在导出…' : '导出 Markdown'}
            </button>
            <button className="primary" onClick={() => void start()} disabled={!total || busy}>
              <Icon name="play" className="sm" />
              {kind === 'wrong' ? '开始重练' : '开始练习'}
            </button>
          </div>
        </div>

        <div className="review-summary">
          <div>
            <span>{title}总数</span>
            <strong>{total}</strong>
          </div>
          <div>
            <span>{searchTerm ? '筛选显示' : '当前显示'}</span>
            <strong>{filteredQuestions.length}</strong>
          </div>
          <span className="hint">{total > 200 ? '单次最多显示和练习 200 题，移除后会继续加载。' : '按最近记录顺序展示。'}</span>
        </div>

        <ErrorBar message={error} onClose={() => setError('')} />

        {questions.length ? (
          <div className="review-toolbar review-toolbar-filter">
            <div className="editor-search-box review-search-box">
              <Icon name="search" className="sm" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelected(new Set());
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setQuery('');
                    setSelected(new Set());
                  }
                }}
                placeholder="搜索题号、题干、题库、题型或章节…"
                aria-label={`搜索${title}题目`}
                autoComplete="off"
              />
              {query ? (
                <button
                  type="button"
                  className="editor-search-clear"
                  onClick={() => {
                    setQuery('');
                    setSelected(new Set());
                  }}
                  aria-label="清除搜索"
                >
                  <Icon name="close" className="sm" />
                </button>
              ) : null}
            </div>
            <span className="editor-search-count">
              {searchTerm ? `找到 ${filteredQuestions.length} / ${questions.length} 题` : `共 ${questions.length} 题`}
            </span>
            {filteredQuestions.length ? (
              <label className="select-all">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                全选当前 {filteredQuestions.length} 题
              </label>
            ) : null}
            <span className="hint">已选 {selectedCount} 题</span>
          </div>
        ) : null}
      </div>

      <div className="review-scroll">
        {loading ? (
          <div className="empty-panel">正在读取{title}…</div>
        ) : filteredQuestions.length ? (
          <div className="review-list">
            {filteredQuestions.map((question) => (
              <div className={`review-row ${selected.has(question.id) ? 'selected' : ''}`} key={question.id}>
                <label className="review-check">
                  <input
                    type="checkbox"
                    checked={selected.has(question.id)}
                    onChange={() => toggle(question.id)}
                    aria-label={`选择 ${question.externalId}`}
                  />
                </label>
                <div className="review-main">
                  <div className="review-meta">
                    <span className="bank-dot" style={{ background: '#8f3b2c' }} />
                    <strong>{question.bankName}</strong>
                    <span className="id-chip">{question.externalId}</span>
                    <span className={`format-badge format-${question.format}`}>{FORMAT_LABEL[question.format] || question.format}</span>
                    {question.state.attemptCount ? <span className="done-badge">已做</span> : null}
                    {kind === 'wrong' ? <span className="badge red">错 {question.state.wrongCount} 次</span> : null}
                    {kind === 'favorites' ? <span className="badge amber">已收藏</span> : null}
                  </div>
                  <p><RichText text={question.stem || '（无题干）'} /></p>
                  <span className="hint">{question.type} · {question.chapter}</span>
                </div>
                <div className="review-actions">
                  <button className="ghost small" onClick={() => setDetail(question)}>
                    查看
                  </button>
                  <button className="ghost small danger" onClick={() => void remove([question.id])} disabled={busy}>
                    移除
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : questions.length ? (
          <div className="empty-panel review-filter-empty">
            <div className="empty-icon">
              <Icon name="search" />
            </div>
            <h2>没有找到匹配的题目</h2>
            <p>尝试更换题号、题干、题库、题型或章节关键词。</p>
            <button
              className="ghost"
              onClick={() => {
                setQuery('');
                setSelected(new Set());
              }}
            >
              清除搜索
            </button>
          </div>
        ) : (
          <div className="empty-panel">
            <div className="empty-icon">
              <Icon name={kind === 'wrong' ? 'checkCircle' : 'star'} />
            </div>
            <h2>{kind === 'wrong' ? '错题本是空的' : '还没有收藏题目'}</h2>
            <p>
              {kind === 'wrong'
                ? '练习中答错的题会自动收进错题本，之后可以集中重练。'
                : '在答题页点击收藏，就能把想反复看的题目集中到这里。'}
            </p>
          </div>
        )}
      </div>

      {detail ? (
        <QuestionDetail
          question={detail}
          onClose={() => setDetail(null)}
          onChanged={() => void load()}
        />
      ) : null}
    </section>
  );
}
