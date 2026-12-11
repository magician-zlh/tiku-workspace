import { useEffect, useMemo, useRef, useState } from 'react';
import { flashcardApi } from '../api';
import type {
  FlashcardDeck,
  FlashcardDeckSettings,
  FlashcardGlobalStats,
  FlashcardNote,
  FlashcardSession,
  FlashcardSummary,
  FlashcardTemplate,
  FlashcardReviewResult,
} from '../api';
import { Icon } from '../Icon';
import { FlashcardFace } from '../components/FlashcardFace';
import { FlashcardNoteForm } from '../components/FlashcardNoteForm';
import { FlashcardTemplateEditor } from '../components/FlashcardTemplateEditor';
import { FlashcardTemplateManager } from '../components/FlashcardTemplateManager';
import { FlashcardExportModal, FlashcardImportModal } from '../components/FlashcardImport';
import { Modal } from '../components/Modal';
import { notifyInfo } from '../notify';

type View = 'library' | 'deck' | 'study' | 'templates' | 'template-manager' | 'result';

function emptySummary(): FlashcardSummary {
  return {
    deckCount: 0,
    dueReviews: 0,
    newAvailable: 0,
    dueTotal: 0,
    mastered: 0,
    totalCards: 0,
    todayReviewed: 0,
    retention7d: 0,
  };
}

function formatDue(value?: string | null) {
  if (!value) return '暂无到期';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '暂无到期';
  const today = new Date();
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  const days = Math.round((target.getTime() - start.getTime()) / 86_400_000);
  if (days <= 0) return '今天到期';
  if (days === 1) return '明天到期';
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日到期`;
}

function deckAccent(deck: FlashcardDeck, index: number) {
  const text = `${deck.name} ${(deck.tags || []).join(' ')}`;
  if (/英语|CET|词汇/.test(text)) return '#8f3b2c';
  if (/政治|公考|常识/.test(text)) return '#4d6b4a';
  if (/法理|判断/.test(text)) return '#a36f2d';
  return ['#8f3b2c', '#4d6b4a', '#a36f2d'][index % 3];
}

function stateLabel(state: number) {
  return ['新卡', '学习中', '复习', '重学'][state] || '新卡';
}

function DeckCreateModal({
  templates,
  initialTemplateId = '',
  onClose,
  onCreated,
}: {
  templates: FlashcardTemplate[];
  initialTemplateId?: string;
  onClose: () => void;
  onCreated: (deck: FlashcardDeck) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [templateId, setTemplateId] = useState(initialTemplateId || templates[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create() {
    if (busy) return;
    if (!name.trim()) {
      setError('请填写词书名称');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await flashcardApi.createDeck({
        name: name.trim(),
        description: description.trim(),
        tags: tags.split(/[，,]/).map((tag) => tag.trim()).filter(Boolean),
        ...(templateId ? { templateId } : {}),
      });
      onCreated(result.deck);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建词书失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="新建词书"
      subtitle={templateId ? '选择一个已有模板，或使用基础模板开始。' : '未选择模板时会自动创建基础问答模板。'}
      onClose={onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={busy}>取消</button>
          <button className="primary" type="button" onClick={() => void create()} disabled={busy}>
            {busy ? '创建中…' : '创建词书'}
          </button>
        </>
      }
    >
      <div className="fc-deck-form">
        {error ? <div className="fc-form-error">{error}</div> : null}
        <label className="fc-form-field wide">
          <span className="fc-form-label">词书名称<em>*</em></span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：CET-6 核心词" autoFocus />
        </label>
        <label className="fc-form-field wide">
          <span className="fc-form-label">简介</span>
          <textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="这本词书要背什么？" />
        </label>
        <label className="fc-form-field">
          <span className="fc-form-label">标签<small>用逗号分隔</small></span>
          <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="例如：英语，CET-6" />
        </label>
        <label className="fc-form-field">
          <span className="fc-form-label">使用模板</span>
          <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
            <option value="">基础问答（自动创建）</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>{template.name}</option>
            ))}
          </select>
        </label>
      </div>
    </Modal>
  );
}

function DeckSettings({ deck, onSaved }: { deck: FlashcardDeck; onSaved: (deck: FlashcardDeck) => void }) {
  const [settings, setSettings] = useState<FlashcardDeckSettings>(deck.settings);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setSettings(deck.settings);
    setSaved(false);
  }, [deck.id, deck.settings]);

  function update<K extends keyof FlashcardDeckSettings>(key: K, value: FlashcardDeckSettings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await flashcardApi.updateDeck(deck.id, { settings });
      onSaved(result.deck);
      setSaved(true);
      notifyInfo('复习设置已保存', '已保存', 'success');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fc-settings">
      <div className="fc-settings-row">
        <label>每日新卡<input type="number" min={0} max={2000} value={settings.newPerDay} onChange={(event) => update('newPerDay', Number(event.target.value))} /></label>
        <label>每日复习上限<input type="number" min={1} max={5000} value={settings.maxReviewsPerDay} onChange={(event) => update('maxReviewsPerDay', Number(event.target.value))} /></label>
      </div>
      <div className="fc-settings-row">
        <label>目标保持率<input type="number" min={70} max={99} value={Math.round(settings.desiredRetention * 100)} onChange={(event) => update('desiredRetention', Number(event.target.value) / 100)} /><small>%</small></label>
        <label>最大间隔<input type="number" min={1} max={3650} value={settings.maximumIntervalDays} onChange={(event) => update('maximumIntervalDays', Number(event.target.value))} /><small>天</small></label>
      </div>
      <div className="fc-settings-row">
        <label>新卡顺序
          <select value={settings.newOrder} onChange={(event) => update('newOrder', event.target.value as FlashcardDeckSettings['newOrder'])}>
            <option value="sequence">按词书顺序</option>
            <option value="random">随机</option>
          </select>
        </label>
        <button className="btn primary" type="button" onClick={() => void save()} disabled={busy}>
          {busy ? '保存中…' : saved ? '已保存' : '保存设置'}
        </button>
      </div>
    </div>
  );
}

export function Flashcards() {
  const [view, setView] = useState<View>('library');
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [summary, setSummary] = useState<FlashcardSummary>(emptySummary());
  const [globalStats, setGlobalStats] = useState<FlashcardGlobalStats | null>(null);
  const [templates, setTemplates] = useState<FlashcardTemplate[]>([]);
  const [upcoming, setUpcoming] = useState<{ date: string; label: string; count: number; isToday: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deckFilter, setDeckFilter] = useState('all');
  const [deckMenuOpen, setDeckMenuOpen] = useState(false);
  const [deletingDeckId, setDeletingDeckId] = useState('');
  const deckPickerRef = useRef<HTMLDivElement | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTemplateId, setCreateTemplateId] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [noteEditor, setNoteEditor] = useState<{ note?: FlashcardNote | null } | null>(null);
  const [selectedDeck, setSelectedDeck] = useState<FlashcardDeck | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<FlashcardTemplate | null>(null);
  const [templateReturnView, setTemplateReturnView] = useState<'deck' | 'library' | 'template-manager'>('deck');
  const [notes, setNotes] = useState<FlashcardNote[]>([]);
  const [sessionActive, setSessionActive] = useState(false);
  const [deckUpcoming, setDeckUpcoming] = useState<{ date: string; label: string; count: number; isToday: boolean }[]>([]);
  const [deckRecent, setDeckRecent] = useState<{ date: string; label: string; count: number; retention: number }[]>([]);
  const [session, setSession] = useState<FlashcardSession | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [result, setResult] = useState<FlashcardReviewResult['summary']>(null);
  const [studyStartedAt, setStudyStartedAt] = useState(Date.now());
  const [studyEditOpen, setStudyEditOpen] = useState(false);
  const [cardStartedAt, setCardStartedAt] = useState(Date.now());

  async function loadLibrary() {
    setLoading(true);
    try {
      const [deckResult, templateResult, statsResult] = await Promise.all([
        flashcardApi.decks(),
        flashcardApi.templates(),
        flashcardApi.globalStats(),
      ]);
      setDecks(deckResult.decks);
      setSummary(deckResult.summary);
      setUpcoming(deckResult.upcoming || []);
      setTemplates(templateResult.templates);
      setGlobalStats(statsResult.stats);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLibrary();
  }, []);

  useEffect(() => {
    if (deckFilter !== 'all' && !decks.some((deck) => deck.id === deckFilter)) setDeckFilter('all');
  }, [decks, deckFilter]);

  useEffect(() => {
    if (!deckMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!deckPickerRef.current?.contains(event.target as Node)) setDeckMenuOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setDeckMenuOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [deckMenuOpen]);

  const deckFilterLabel = deckFilter === 'all'
    ? `全部词书（${decks.length}）`
    : decks.find((deck) => deck.id === deckFilter)?.name || `全部词书（${decks.length}）`;

  const heroDeck = useMemo(() => {
    return [...decks].sort((a, b) => (b.stats?.dueTotal || 0) - (a.stats?.dueTotal || 0))[0] || null;
  }, [decks]);

  const filteredDecks = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return decks.filter((deck) => {
      if (deckFilter !== 'all' && deck.id !== deckFilter) return false;
      if (!keyword) return true;
      return `${deck.name} ${deck.description} ${(deck.tags || []).join(' ')}`.toLowerCase().includes(keyword);
    });
  }, [decks, search, deckFilter]);

  async function openDeck(deck: FlashcardDeck) {
    const result = await flashcardApi.getDeck(deck.id);
    setSelectedDeck(result.deck);
    setSelectedTemplate(result.template);
    setNotes(result.notes);
    setDeckUpcoming(result.upcoming || []);
    setDeckRecent(result.recent || []);
    setSessionActive(result.sessionActive);
    setView('deck');
  }

  function openTemplateManager() {
    setView('template-manager');
  }

  function editTemplateFromManager(template: FlashcardTemplate) {
    setSelectedDeck(decks.find((deck) => deck.templateId === template.id) || null);
    setSelectedTemplate(template);
    setTemplateReturnView('template-manager');
    setView('templates');
  }

  async function deleteTemplate(template: FlashcardTemplate) {
    await flashcardApi.removeTemplate(template.id);
    await loadLibrary();
    notifyInfo('模板已删除', '删除成功', 'success');
  }

  function openTemplateEditor(deck: FlashcardDeck, template: FlashcardTemplate | undefined) {
    if (!template) {
      notifyInfo('没有找到这本词书绑定的模板。');
      return;
    }
    setSelectedDeck(deck);
    setSelectedTemplate(template);
    setTemplateReturnView('library');
    setView('templates');
  }

  async function deleteDeckFromLibrary(deck: FlashcardDeck) {
    if (deletingDeckId) return;
    if (!window.confirm(`删除词书「${deck.name}」及其全部笔记、卡片和复习记录？`)) return;
    setDeletingDeckId(deck.id);
    try {
      await flashcardApi.removeDeck(deck.id);
      if (selectedDeck?.id === deck.id) {
        setSelectedDeck(null);
        setSelectedTemplate(null);
      }
      await loadLibrary();
      notifyInfo('词书已删除', '删除成功', 'success');
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : '删除词书失败', '删除失败', 'error');
    } finally {
      setDeletingDeckId('');
    }
  }

  async function refreshSelectedDeck(deckId = selectedDeck?.id) {
    if (!deckId) return;
    const result = await flashcardApi.getDeck(deckId);
    setSelectedDeck(result.deck);
    setSelectedTemplate(result.template);
    setNotes(result.notes);
    setDeckUpcoming(result.upcoming || []);
    setDeckRecent(result.recent || []);
    setSessionActive(result.sessionActive);
    setDecks((current) => current.map((deck) => (deck.id === result.deck.id ? result.deck : deck)));
  }

  async function refreshStudySession(deckId: string) {
    const result = await flashcardApi.currentSession(deckId);
    if (result.session) setSession(result.session);
  }

  async function startStudy(targetDeck?: FlashcardDeck) {
    const deck = targetDeck || selectedDeck;
    if (!deck) return;
    const result = await flashcardApi.startSession(deck.id);
    if (result.empty || !result.session) {
      notifyInfo('当前没有到期卡片或新卡，稍后再来。');
      await refreshSelectedDeck(deck.id);
      return;
    }
    setSession(result.session);
    setRevealed(false);
    setStudyStartedAt(Date.now());
    setCardStartedAt(Date.now());
    setView('study');
  }

  async function startToday() {
    if (!heroDeck) {
      setCreateOpen(true);
      setCreateTemplateId('');
      return;
    }
    const detail = await flashcardApi.getDeck(heroDeck.id);
    setSelectedDeck(detail.deck);
    setSelectedTemplate(detail.template);
    setNotes(detail.notes);
    setSessionActive(detail.sessionActive);
    setView('deck');
    await startStudy(detail.deck);
  }

  async function rate(rating: 1 | 2 | 3 | 4) {
    if (!selectedDeck || !session?.currentCard) return;
    const result = await flashcardApi.review(selectedDeck.id, {
      cardId: session.currentCard.id,
      rating,
      durationMs: Date.now() - cardStartedAt,
    });
    if (result.completed) {
      setResult(result.summary);
      setSession(null);
      setView('result');
      await refreshSelectedDeck(selectedDeck.id);
      await loadLibrary();
      return;
    }
    if (result.session) {
      setSession(result.session);
      setRevealed(false);
      setCardStartedAt(Date.now());
    }
  }

  async function undo() {
    if (!selectedDeck) return;
    try {
      const result = await flashcardApi.undo(selectedDeck.id);
      setSession(result.session);
      setRevealed(false);
      setCardStartedAt(Date.now());
    } catch {
      // The API client already surfaced the error.
    }
  }

  async function resetAndStart() {
    if (!selectedDeck) return;
    if (!window.confirm('重新开始会放弃当前未完成的队列，但已评分的卡片进度会保留。继续吗？')) return;
    await flashcardApi.resetSession(selectedDeck.id);
    setResult(null);
    await startStudy();
  }

  useEffect(() => {
    if (view !== 'study' || !session?.currentCard) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        setRevealed(true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        void undo();
      } else if (['1', '2', '3', '4'].includes(event.key) && revealed) {
        event.preventDefault();
        void rate(Number(event.key) as 1 | 2 | 3 | 4);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setView('deck');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, session, revealed, selectedDeck]);

  if (view === 'templates' && selectedTemplate) {
    return (
      <FlashcardTemplateEditor
        deck={selectedDeck}
        template={selectedTemplate}
        onBack={() => setView(templateReturnView)}
        onSaved={(template) => {
          setSelectedTemplate(template);
          setView(templateReturnView);
          if (templateReturnView === 'deck' && selectedDeck) void refreshSelectedDeck(selectedDeck.id);
          void loadLibrary();
        }}
      />
    );
  }

  if (view === 'template-manager') {
    return (
      <FlashcardTemplateManager
        templates={templates}
        decks={decks}
        onBack={() => setView('library')}
        onEdit={editTemplateFromManager}
        onDelete={deleteTemplate}
      />
    );
  }

  if (view === 'study' && selectedDeck && session?.currentCard) {
    const card = session.currentCard;
    const currentNote = notes.find((note) => note.id === card.noteId) || {
      id: card.noteId,
      deckId: card.deckId,
      externalId: card.noteExternalId,
      fields: card.fields,
      tags: card.tags,
      sortOrder: 0,
      createdAt: '',
      updatedAt: '',
    };
    return (
      <div className="fc-study-shell">
        <div className="fc-study-top">
          <button className="ghost small fc-study-exit" type="button" onClick={() => setView('deck')}>
            <Icon name="chevronLeft" className="sm" />退出复习
          </button>
          <div className="fc-study-heading">
            <strong>{selectedDeck.name}</strong>
            <span>今日复习 · FSRS 四档自评</span>
            <div className="fc-study-progress-row">
              <div className="fc-study-progress"><i style={{ width: `${((session.session.position + 1) / session.session.total) * 100}%` }} /></div>
              <span>{session.session.position + 1} / {session.session.total}</span>
            </div>
          </div>
        </div>
        <div className="fc-study-stage">
          <div className={`fc-flashcard-wrap ${revealed ? 'revealed' : ''}`}>
            <div
              className={`fc-flashcard ${revealed ? 'flipped' : ''}`}
              tabIndex={0}
              role="button"
              aria-label="翻面查看答案"
              aria-pressed={revealed}
              onClick={() => setRevealed(true)}
              onKeyDown={(event) => {
                if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setRevealed(true); }
              }}
            >
              <div className="fc-flashcard-inner">
                <div className="fc-card-face fc-card-front">
                  <div className="fc-card-meta">
                    <span className="fc-card-tag">{card.templateName}</span>
                    <span className="fc-card-meta-right">
                      <span>{card.noteExternalId}</span>
                      <button className="fc-card-edit" type="button" onClick={(event) => { event.stopPropagation(); setStudyEditOpen(true); }} title="编辑这张卡片">
                        <Icon name="edit" className="sm" />编辑
                      </button>
                    </span>
                  </div>
                  <div className="fc-card-front-main">
                    <FlashcardFace card={card} side="front" fields={selectedTemplate?.fields || []} deckId={selectedDeck.id} showEmptyHint={false} />
                  </div>
                  <div className="fc-card-front-footer"><span>{card.tags.join(' · ') || '闪卡'}</span><span>点击卡片或按空格翻面</span></div>
                </div>
                <div className="fc-card-face fc-card-back">
                  <div className="fc-card-meta">
                    <span className="fc-card-tag">背面 · {card.templateName}</span>
                    <span className="fc-card-meta-right">
                      <span>{card.noteExternalId}</span>
                      <button className="fc-card-edit" type="button" onClick={(event) => { event.stopPropagation(); setStudyEditOpen(true); }} title="编辑这张卡片">
                        <Icon name="edit" className="sm" />编辑
                      </button>
                    </span>
                  </div>
                  <div className="fc-card-back-main">
                    <FlashcardFace card={card} side="back" fields={selectedTemplate?.fields || []} deckId={selectedDeck.id} showFrontPrompt showEmptyHint={false} showFieldLabels />
                  </div>
                  <div className="fc-card-back-footer"><span>{card.tags.join(' · ') || '闪卡'}</span><span>按 1–4 评分</span></div>
                </div>
              </div>
            </div>
            <div className="fc-flashcard-actions">
              {!revealed ? (
                <button className="fc-reveal-btn" type="button" onClick={() => setRevealed(true)}>
                  <Icon name="flip" className="sm" />显示答案
                </button>
              ) : (
                <div className="fc-rating-wrap">
                  <div className="fc-rating-hint">这次记得怎么样？</div>
                  <div className="fc-rating-row">
                    <button className="fc-rating again" type="button" onClick={() => void rate(1)}>忘记<small>重来</small></button>
                    <button className="fc-rating hard" type="button" onClick={() => void rate(2)}>模糊<small>较难</small></button>
                    <button className="fc-rating good" type="button" onClick={() => void rate(3)}>记得<small>正常</small></button>
                    <button className="fc-rating easy" type="button" onClick={() => void rate(4)}>简单<small>轻松</small></button>
                  </div>
                </div>
              )}
              <button className="fc-study-prev" type="button" onClick={() => void undo()} disabled={session.session.position === 0}>
                <Icon name="undo" className="sm" />上一张
              </button>
            </div>
          </div>
        </div>
        {studyEditOpen && selectedTemplate ? (
          <FlashcardNoteForm
            deck={selectedDeck}
            template={selectedTemplate}
            note={currentNote}
            card={card}
            onClose={() => setStudyEditOpen(false)}
            onSaved={() => {
              setStudyEditOpen(false);
              void refreshStudySession(selectedDeck.id);
              void refreshSelectedDeck(selectedDeck.id);
              void loadLibrary();
            }}
          />
        ) : null}
      </div>
    );
  }

  if (view === 'result' && result && selectedDeck) {
    const total = Math.max(1, result.total);
    const bars = [
      { key: 'again', label: '忘记', count: result.counts.again, color: 'var(--red)' },
      { key: 'hard', label: '模糊', count: result.counts.hard, color: 'var(--gold)' },
      { key: 'good', label: '记得', count: result.counts.good, color: 'var(--green)' },
      { key: 'easy', label: '简单', count: result.counts.easy, color: 'var(--accent)' },
    ];
    return (
      <div className="fc-result-shell">
        <div className="fc-result-mark"><Icon name="check" /></div>
        <h2>今天的队列完成了</h2>
        <p>{selectedDeck.name} · {result.total} 张卡片 · 用时 {Math.floor(result.durationSeconds / 60)} 分 {result.durationSeconds % 60} 秒</p>
        <div className="fc-result-numbers">
          <div><span>记住了</span><strong>{result.remembered}</strong><small>本次记得率 {result.percent}%</small></div>
          <div><span>本次卡片</span><strong>{result.total}</strong><small>已完成</small></div>
          <div><span>连续复习</span><strong>{globalStats?.streak || 0} 天</strong><small>保持记录</small></div>
        </div>
        <div className="fc-rating-breakdown">
          <h3>本次评分分布</h3>
          {bars.map((bar) => (
            <div className="fc-rating-bar-row" key={bar.key}>
              <span>{bar.label}</span>
              <div className="fc-rating-bar"><i style={{ width: `${(bar.count / total) * 100}%`, background: bar.color }} /></div>
              <b>{bar.count}</b>
            </div>
          ))}
        </div>
        <div className="fc-result-actions">
          <button className="btn" type="button" onClick={() => { setView('library'); void loadLibrary(); }}>返回词书库</button>
          <button className="btn primary" type="button" onClick={() => void resetAndStart()}>再复习一轮</button>
        </div>
      </div>
    );
  }

  if (view === 'deck' && selectedDeck) {
    const stats = selectedDeck.stats;
    const queueTotal = stats?.dueTotal || 0;
    const queueMinutes = Math.max(1, Math.ceil(queueTotal * 0.55));
    const primaryCardTemplate = selectedTemplate?.cardTemplates.find((item) => item.enabled);
    const noteFrontKey = primaryCardTemplate?.front[0]?.field || selectedTemplate?.fields.find((field) => field.type !== 'image' && field.type !== 'audio')?.key || 'front';
    const noteBackKey = primaryCardTemplate?.back[0]?.field || selectedTemplate?.fields.filter((field) => field.type !== 'image' && field.type !== 'audio')[1]?.key || 'back';
    return (
      <div className="fc-page fc-deck-page">
        <button className="ghost small back-link" type="button" onClick={() => { setView('library'); void loadLibrary(); }}>
          <Icon name="chevronLeft" className="sm" />返回词书库
        </button>
        <div className="fc-deck-hero">
          <div className="fc-deck-hero-main">
            <div className="fc-deck-icon"><Icon name="cards" /></div>
            <div>
              <span className="fc-eyebrow">{selectedDeck.description || '闪卡词书'}</span>
              <h1>{selectedDeck.name}</h1>
              <p>{stats?.noteCount || 0} 条笔记 · {stats?.totalCards || 0} 张卡片 · 模板：{selectedTemplate?.name || '—'}</p>
              <div className="fc-tags">{(selectedDeck.tags || []).map((tag) => <span key={tag}>{tag}</span>)}</div>
            </div>
          </div>
          <div className="fc-deck-hero-actions">
            <button className="btn" type="button" onClick={() => setExportOpen(true)}><Icon name="download" className="sm" />导出</button>
            <button className="btn" type="button" onClick={() => { setTemplateReturnView('deck'); setView('templates'); }}><Icon name="layers" className="sm" />编辑模板</button>
            <button className="btn" type="button" onClick={() => setNoteEditor({})}><Icon name="plus" className="sm" />添加笔记</button>
            <button className="btn primary" type="button" onClick={() => void startStudy()}><Icon name="play" className="sm" />{sessionActive ? '继续复习' : '开始复习'}</button>
          </div>
        </div>
        <div className="fc-stat-grid">
          <div className="fc-stat"><span>今日到期</span><strong>{stats?.dueReviews || 0}</strong><small>到期复习卡</small></div>
          <div className="fc-stat"><span>新卡</span><strong>{stats?.newAvailable || 0}</strong><small>按每日上限引入</small></div>
          <div className="fc-stat"><span>已掌握</span><strong>{stats?.mastered || 0}</strong><small>稳定度 ≥ 21 天</small></div>
          <div className="fc-stat"><span>卡片总数</span><strong>{stats?.totalCards || 0}</strong><small>全部卡片</small></div>
        </div>
        <div className="fc-deck-grid">
          <section className="fc-panel fc-notes-panel">
            <div className="fc-panel-head">
              <div><h2>笔记与卡片</h2><p>一条笔记可以生成多张不同问法的卡片。</p></div>
              <button className="ghost small" type="button" onClick={() => setNoteEditor({})}>添加笔记</button>
            </div>
            <div className="fc-note-list">
              {notes.map((note, index) => (
                <div className="fc-note-row" key={note.id}>
                  <button className="fc-note-main" type="button" onClick={() => setNoteEditor({ note })}>
                    <span className="fc-note-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="fc-note-copy">
                      <b>{String(note.fields[noteFrontKey] || '未命名笔记')}</b>
                      {note.fields[noteBackKey] != null && String(note.fields[noteBackKey]).trim() !== '' ? (
                        <span>{String(note.fields[noteBackKey])}</span>
                      ) : null}
                    </span>
                    <span className="fc-note-meta"><b>{note.cardCount || 0} 张卡</b><span>{formatDue(note.nextDue)}</span></span>
                  </button>
                  <button className="fc-icon-btn danger" type="button" onClick={async () => {
                    if (!window.confirm('删除这条笔记及其卡片和复习记录？')) return;
                    await flashcardApi.removeNote(note.id);
                    await refreshSelectedDeck(selectedDeck.id);
                    await loadLibrary();
                  }} aria-label="删除笔记"><Icon name="trash" className="sm" /></button>
                </div>
              ))}
              {!notes.length ? <div className="fc-empty-inline">还没有笔记，先添加一条或导入词书。</div> : null}
            </div>
          </section>
          <section className="fc-panel fc-config-panel">
            <div className="fc-panel-head"><div><h2>本组配置</h2><p>复习节奏与卡片生成规则。</p></div></div>
            <DeckSettings deck={selectedDeck} onSaved={(deck) => { setSelectedDeck(deck); setDecks((current) => current.map((item) => (item.id === deck.id ? deck : item))); }} />
            <div className="fc-settings-note">修改模板结构不会删除已有笔记的旧字段值；停用卡片模板会暂停对应卡片，但保留历史。</div>
            <div className="fc-start-card">
              <div className="fc-start-overview">
                <div className="fc-start-count">
                  <span>今日队列</span>
                  <strong>{queueTotal}<small>张</small></strong>
                </div>
                <div className="fc-start-side">
                  <div className="fc-start-breakdown">
                    <span>到期 <b>{stats?.dueReviews || 0}</b></span>
                    <span>新卡 <b>{stats?.newAvailable || 0}</b></span>
                  </div>
                  <span className="fc-start-time">约 {queueMinutes} 分钟</span>
                </div>
              </div>
              <button className="btn primary" type="button" onClick={() => void startStudy()}>
                <Icon name="play" className="sm" />{sessionActive ? '继续复习' : '开始复习'} {queueTotal} 张
              </button>
              <p>包含到期复习卡与新卡；可随时退出，进度自动保存。</p>
            </div>
          </section>
        </div>
        <div className="fc-detail-bottom">
          <section className="fc-panel fc-rhythm-panel">
            <div className="fc-panel-head"><div><h2>复习节奏</h2><p>按 FSRS 状态自动安排，不需要手动排日期。</p></div><span className="fc-mini-tag accent">FSRS</span></div>
            <div className="fc-mini-schedule">
              {(deckUpcoming.length ? deckUpcoming : Array.from({ length: 7 }, (_, index) => ({ label: ['今天', '周二', '周三', '周四', '周五', '周六', '周日'][index], count: 0, isToday: index === 0 }))).map((day) => {
                const max = Math.max(1, ...(deckUpcoming.length ? deckUpcoming : [{ count: 1 }]).map((item) => item.count));
                return <div key={`${day.label}-${day.count}`}><i style={{ height: `${Math.max(4, (day.count / max) * 100)}%` }} /><span>{day.label}</span></div>;
              })}
            </div>
          </section>
          <section className="fc-panel fc-recent-panel">
            <div className="fc-panel-head"><div><h2>最近记录</h2><p>这台设备上的复习活动。</p></div></div>
            {deckRecent.length ? deckRecent.map((item) => (
              <div className="fc-recent-row" key={item.date}><span>{item.label}</span><b>{item.count} 张 · {item.retention}% 记得</b></div>
            )) : <div className="fc-empty-inline">还没有复习记录。</div>}
          </section>
        </div>
        {exportOpen ? (
          <FlashcardExportModal deck={selectedDeck} onClose={() => setExportOpen(false)} />
        ) : null}
        {noteEditor ? (
          <FlashcardNoteForm
            deck={selectedDeck}
            template={selectedTemplate!}
            note={noteEditor.note}
            onClose={() => setNoteEditor(null)}
            onSaved={() => { void refreshSelectedDeck(selectedDeck.id); void loadLibrary(); }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="fc-page fc-library">
      <div className="page-head">
        <div className="page-title">
          <span className="kicker"><Icon name="cards" className="sm" />记忆工作台</span>
          <h1>闪卡背诵</h1>
          <p>用模板组织知识，用间隔重复把它留在记忆里。</p>
        </div>
      </div>

      <div className="fc-stat-strip">
        <div className="fc-stat">
          <div className="fc-stat-label"><Icon name="clock" className="sm" />今日到期</div>
          <div className="fc-stat-value">{summary.dueTotal}<small>张</small></div>
        </div>
        <div className="fc-stat">
          <div className="fc-stat-label"><Icon name="check" className="sm" />今日已复习</div>
          <div className="fc-stat-value">{summary.todayReviewed}<small>张</small></div>
        </div>
        <div className="fc-stat">
          <div className="fc-stat-label"><Icon name="layers" className="sm" />卡片总数</div>
          <div className="fc-stat-value">{summary.totalCards}<small>张</small></div>
        </div>
        <div className="fc-stat">
          <div className="fc-stat-label"><Icon name="target" className="sm" />连续复习</div>
          <div className="fc-stat-value">{globalStats?.streak || 0}<small>天</small></div>
        </div>
      </div>

      <div className="fc-home-grid">
        <section className="fc-review-hero">
          <div className="fc-hero-label">今天的记忆队列</div>
          <div className="fc-hero-main">
            <div className="fc-hero-copy">
              <h2>先复习，再认识</h2>
              <p>{heroDeck ? `优先词书：${heroDeck.name}` : '创建或导入一本词书，开始今天的记忆。'}</p>
              <div className="fc-hero-number">
                <strong>{summary.dueTotal}</strong>
                <span>张待完成 · <b>约 {Math.max(1, Math.ceil(summary.dueTotal * 0.55))} 分钟</b></span>
              </div>
              <div className="fc-hero-actions">
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => {
                    if (decks.length) void startToday();
                    else {
                      setCreateTemplateId('');
                      setCreateOpen(true);
                    }
                  }}
                >
                  <Icon name={decks.length ? 'play' : 'plus'} className="sm" />{decks.length ? '开始今日复习' : '新建第一本词书'}
                </button>
                <span className="fc-hero-note"><Icon name="flip" className="sm" />空格翻面 · 1–4 评分</span>
              </div>
            </div>
            <div className="fc-hero-queue">
              <div className="fc-hero-queue-head"><span>队列构成</span><b>{summary.dueTotal} 张</b></div>
              <div className="fc-hero-queue-bar">
                <i className="review" style={{ width: `${summary.dueTotal ? (summary.dueReviews / summary.dueTotal) * 100 : 0}%` }} />
                <i className="new" style={{ width: `${summary.dueTotal ? (summary.newAvailable / summary.dueTotal) * 100 : 0}%` }} />
              </div>
              <div className="fc-hero-queue-legend">
                <span><i />到期复习 <b>{summary.dueReviews}</b></span>
                <span><i className="new" style={{ width: `${summary.dueTotal ? (summary.newAvailable / summary.dueTotal) * 100 : 0}%` }} />新卡 <b>{summary.newAvailable}</b></span>
              </div>
              <div className="fc-hero-queue-foot">按每日上限引入 · 最近 7 天保持率 {summary.retention7d}%</div>
            </div>
            <div className="fc-card-stack" aria-hidden="true">
              <div className="fc-stack-card" />
              <div className="fc-stack-card" />
              <div className="fc-stack-card"><small>闪卡复习</small><b>{heroDeck ? heroDeck.name.slice(0, 8) : '开始记忆'}</b><i /></div>
            </div>
          </div>
        </section>

        <section className="fc-rhythm-card">
          <div className="fc-card-head">
            <div><h2>未来 7 天</h2><p>到期卡片分布</p></div>
            <span className="fc-mini-tag">FSRS</span>
          </div>
          <div className="fc-rhythm-bars">
            {(upcoming.length ? upcoming : Array.from({ length: 7 }, (_, index) => ({ label: ['今天', '周二', '周三', '周四', '周五', '周六', '周日'][index], count: 0, isToday: index === 0 }))).map((day) => {
              const max = Math.max(1, ...(upcoming.length ? upcoming : [{ count: 1 }]).map((item) => item.count));
              return (
                <div className={`fc-rhythm-col ${day.isToday ? 'today' : ''}`} key={`${day.label}-${day.count}`}>
                  <i style={{ height: `${Math.max(4, (day.count / max) * 100)}%` }} />
                  <span>{day.label}{day.count ? ` ${day.count}` : ''}</span>
                </div>
              );
            })}
          </div>
          <div className="fc-rhythm-foot"><span>到期复习优先</span><span>今日 {summary.dueReviews} 张复习卡</span></div>
        </section>
      </div>

      <div className="fc-section-head">
        <div className="fc-section-title">
          <h2>我的词书</h2>
          <p>词书决定内容，模板决定一张笔记生成几张卡片。</p>
        </div>
        <div className="fc-library-tools">
          <label className="fc-search">
            <Icon name="search" className="sm" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索词书" />
          </label>
          <div className={`fc-deck-picker-wrap ${deckMenuOpen ? 'open' : ''}`.trim()} ref={deckPickerRef}>
            <button
              className={`fc-deck-picker ${deckMenuOpen ? 'open' : ''}`.trim()}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={deckMenuOpen}
              onClick={() => setDeckMenuOpen((value) => !value)}
            >
              <Icon name="book" className="sm" />
              <span>{deckFilterLabel}</span>
              <Icon name="chevronRight" className="sm fc-picker-chevron" />
            </button>
            {deckMenuOpen ? (
              <div className="fc-deck-picker-menu" role="listbox" aria-label="选择词书">
                <button
                  className={deckFilter === 'all' ? 'selected' : ''}
                  type="button"
                  role="option"
                  aria-selected={deckFilter === 'all'}
                  onClick={() => { setDeckFilter('all'); setDeckMenuOpen(false); }}
                >
                  <span>全部词书</span>
                  <small>{decks.length} 本</small>
                  {deckFilter === 'all' ? <Icon name="check" className="sm" /> : null}
                </button>
                {decks.map((deck) => (
                  <button
                    key={deck.id}
                    className={deckFilter === deck.id ? 'selected' : ''}
                    type="button"
                    role="option"
                    aria-selected={deckFilter === deck.id}
                    onClick={() => { setDeckFilter(deck.id); setDeckMenuOpen(false); }}
                  >
                    <span>{deck.name}</span>
                    {deckFilter === deck.id ? <Icon name="check" className="sm" /> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="fc-section-actions">
            <button className="btn" type="button" onClick={() => setImportOpen(true)}><Icon name="upload" className="sm" />导入词书</button>
            <button className="btn primary" type="button" onClick={() => { setCreateTemplateId(''); setCreateOpen(true); }}><Icon name="plus" className="sm" />新建词书</button>
          </div>
        </div>
      </div>

      <div className="fc-library-body">
        {loading ? <div className="fc-loading">正在加载词书…</div> : null}
        {!loading && !filteredDecks.length ? (
          <div className="fc-empty-state">
            <div className="fc-empty-icon"><Icon name="cards" /></div>
            <h2>{decks.length ? '没有匹配的词书' : '还没有词书'}</h2>
            <p>{decks.length ? '换个关键词或标签试试。' : '新建一本词书，或从模板导入一本。'}</p>
          </div>
        ) : null}
        <div className="fc-library-deck-grid">
          {filteredDecks.map((deck, index) => {
            const template = templates.find((item) => item.id === deck.templateId);
            const mastery = deck.stats?.totalCards ? Math.round(((deck.stats.mastered || 0) / deck.stats.totalCards) * 100) : 0;
            const accent = deckAccent(deck, index);
            const cardTemplateNames = (template?.cardTemplates || []).filter((item) => item.enabled).map((item) => item.name);
            return (
              <div
                className="fc-deck-card"
                key={deck.id}
                role="button"
                tabIndex={0}
                style={{ ['--fc-deck-accent' as string]: accent }}
                onClick={() => void openDeck(deck)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void openDeck(deck);
                  }
                }}
              >
                <div className="fc-deck-top">
                  <span className="fc-deck-icon"><Icon name={index % 3 === 1 ? 'book' : index % 3 === 2 ? 'layers' : 'cards'} /></span>
                  <div className="fc-deck-card-actions">
                    <button
                      className="fc-deck-template-edit"
                      type="button"
                      title={`编辑模板：${template?.name || ''}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        openTemplateEditor(deck, template);
                      }}
                    >
                      <Icon name="layers" className="sm" />
                      <span>编辑模板</span>
                    </button>
                    <button
                      className="fc-deck-delete"
                      type="button"
                      title="删除词书"
                      disabled={deletingDeckId === deck.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        void deleteDeckFromLibrary(deck);
                      }}
                    >
                      <Icon name="trash" className="sm" />
                      <span>{deletingDeckId === deck.id ? '删除中' : '删除'}</span>
                    </button>
                  </div>
                </div>
                <div className="fc-deck-name">{deck.name}</div>
                <div className="fc-deck-meta">{deck.description || '暂无简介'} · {deck.stats?.noteCount || 0} 条笔记</div>
                <div className="fc-deck-tags">
                  {cardTemplateNames.slice(0, 2).map((name, tagIndex) => <span className={`fc-mini-tag ${tagIndex === 0 ? 'accent' : ''}`} key={name}>{name}</span>)}
                  {(deck.tags || []).slice(0, 2).map((tag) => <span className="fc-mini-tag" key={tag}>{tag}</span>)}
                </div>
                <div className="fc-deck-bottom">
                  <div className="fc-deck-progress"><i style={{ width: `${mastery}%` }} /></div>
                  <div className="fc-deck-stats">
                    <span><b>{deck.stats?.dueReviews || 0}</b> 张到期</span>
                    <span><b>{deck.stats?.newAvailable || 0}</b> 张新卡</span>
                    <span>掌握 {mastery}%</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {templates.length ? (
          <div className="fc-template-section">
            <div className="fc-template-section-head">
              <div>
                <h2>卡片模板</h2>
                <p>管理字段和卡片问法，或基于模板新建词书。</p>
              </div>
              <div className="fc-template-section-actions">
                <a className="btn ghost small" href="/api/flashcards/template-pack" download title="下载通用词书模板包（含 3 套示例）">
                  <Icon name="download" className="sm" />模板包
                </a>
                <button className="ghost small" type="button" onClick={openTemplateManager}>管理模板</button>
              </div>
            </div>
            <div className="fc-template-strip">
              {templates.slice(0, 2).map((template) => (
                <button className="fc-template-card" type="button" key={template.id} onClick={() => { setCreateTemplateId(template.id); setCreateOpen(true); }}>
                  <span className="fc-template-icon"><Icon name="cards" /></span>
                  <span className="fc-template-main">
                    <strong>{template.name}</strong>
                    <span>{template.fields.length} 个字段 · {template.cardTemplates.filter((item) => item.enabled).length} 个卡片模板 · 可自定义媒体</span>
                  </span>
                  <Icon name="chevronRight" className="sm" />
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      {createOpen ? (
        <DeckCreateModal
          templates={templates}
          initialTemplateId={createTemplateId}
          onClose={() => setCreateOpen(false)}
          onCreated={(deck) => { setDecks((current) => [deck, ...current]); void loadLibrary(); void openDeck(deck); }}
        />
      ) : null}
      {importOpen ? (
        <FlashcardImportModal
          onClose={() => setImportOpen(false)}
          onImported={() => { void loadLibrary(); }}
        />
      ) : null}
    </div>
  );
}
