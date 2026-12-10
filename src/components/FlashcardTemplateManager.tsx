import { useState } from 'react';
import type { FlashcardDeck, FlashcardTemplate } from '../api';
import { Icon } from '../Icon';

export function FlashcardTemplateManager({
  templates,
  decks,
  onBack,
  onEdit,
  onDelete,
}: {
  templates: FlashcardTemplate[];
  decks: FlashcardDeck[];
  onBack: () => void;
  onEdit: (template: FlashcardTemplate) => void;
  onDelete: (template: FlashcardTemplate) => Promise<void>;
}) {
  const [deletingId, setDeletingId] = useState('');
  const [error, setError] = useState('');

  async function remove(template: FlashcardTemplate) {
    const used = template.deckCount ?? decks.filter((deck) => deck.templateId === template.id).length;
    if (used) {
      setError(`「${template.name}」仍被 ${used} 本词书使用，请先删除或切换相关词书。`);
      return;
    }
    if (!window.confirm(`删除模板「${template.name}」？此操作不可撤销。`)) return;
    setDeletingId(template.id);
    setError('');
    try {
      await onDelete(template);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '删除模板失败');
    } finally {
      setDeletingId('');
    }
  }

  return (
    <div className="fc-template-manager-page">
      <button className="ghost small fc-template-manager-back" type="button" onClick={onBack}>
        <Icon name="chevronLeft" className="sm" />返回词书库
      </button>
      <div className="fc-template-manager-top">
        <div>
          <span className="kicker"><Icon name="layers" className="sm" />模板管理</span>
          <h1>卡片模板</h1>
          <p>管理字段结构和卡片问法；被词书使用的模板不能直接删除。</p>
        </div>
        <span className="fc-template-count">{templates.length} 个模板</span>
      </div>

      {error ? <div className="fc-form-error">{error}</div> : null}

      {templates.length ? (
        <div className="fc-template-manager-grid">
          {templates.map((template) => {
            const used = template.deckCount ?? decks.filter((deck) => deck.templateId === template.id).length;
            const enabledCards = template.cardTemplates.filter((card) => card.enabled !== false);
            return (
              <article className="fc-template-manage-card" key={template.id}>
                <div className="fc-template-manage-head">
                  <span className="fc-template-manage-icon"><Icon name="layers" /></span>
                  <div className="fc-template-manage-title">
                    <h2>{template.name}</h2>
                    <p>{template.fields.length} 个字段 · {enabledCards.length} 个卡片模板</p>
                  </div>
                  <span className={`fc-template-usage ${used ? 'used' : 'free'}`}>
                    {used ? `${used} 本词书使用中` : '未使用'}
                  </span>
                </div>
                <div className="fc-template-manage-tags">
                  {enabledCards.map((card) => <span key={card.id}>{card.name}</span>)}
                </div>
                <div className="fc-template-manage-actions">
                  <button className="ghost small" type="button" onClick={() => onEdit(template)}>
                    <Icon name="edit" className="sm" />编辑
                  </button>
                  <button
                    className="ghost small danger"
                    type="button"
                    disabled={Boolean(used) || deletingId === template.id}
                    title={used ? '请先删除或切换使用该模板的词书' : '删除模板'}
                    onClick={() => void remove(template)}
                  >
                    <Icon name="trash" className="sm" />
                    {deletingId === template.id ? '删除中…' : '删除'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="empty-panel">
          <div className="empty-icon"><Icon name="layers" /></div>
          <h2>还没有卡片模板</h2>
          <p>从词书库编辑一本词书的模板，或新建词书时创建模板。</p>
          <button className="primary" type="button" onClick={onBack}>返回词书库</button>
        </div>
      )}
    </div>
  );
}
