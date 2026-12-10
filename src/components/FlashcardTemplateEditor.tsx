import { useMemo, useState } from 'react';
import { flashcardApi } from '../api';
import type {
  FlashcardCard,
  FlashcardCardTemplate,
  FlashcardDeck,
  FlashcardField,
  FlashcardFieldRef,
  FlashcardFieldType,
  FlashcardTemplate,
} from '../api';
import { Icon } from '../Icon';
import { FlashcardFace } from './FlashcardFace';

const FIELD_TYPE_LABELS: Record<FlashcardFieldType, string> = {
  text: '短文本',
  longtext: '长文本',
  image: '图片',
  audio: '音频',
  formula: '公式',
  number: '数字',
  date: '日期',
};

function newField(existing: FlashcardField[]): FlashcardField {
  let index = 1;
  while (existing.some((field) => field.key === `field_${index}`)) index += 1;
  return { key: `field_${index}`, label: `字段 ${index}`, type: 'text', required: false };
}

function newCardTemplate(existing: FlashcardCardTemplate[]): FlashcardCardTemplate {
  let index = 1;
  while (existing.some((card) => card.id === `card_${index}`)) index += 1;
  return {
    id: `card_${index}`,
    name: `卡片 ${index}`,
    enabled: true,
    front: [],
    back: [],
  };
}

function refFor(field: FlashcardField): FlashcardFieldRef {
  return {
    field: field.key,
    display: field.type === 'image' || field.type === 'audio' || field.type === 'formula' ? field.type : 'text',
  };
}

function displayForType(type: FlashcardFieldType) {
  return type === 'image' || type === 'audio' || type === 'formula' ? type : 'text';
}

export function FlashcardTemplateEditor({
  deck,
  template,
  onBack,
  onSaved,
}: {
  deck: FlashcardDeck | null;
  template: FlashcardTemplate;
  onBack: () => void;
  onSaved: (template: FlashcardTemplate) => void;
}) {
  const [name, setName] = useState(template.name);
  const [fields, setFields] = useState<FlashcardField[]>(template.fields.map((field) => ({ ...field })));
  const [cardTemplates, setCardTemplates] = useState<FlashcardCardTemplate[]>(
    template.cardTemplates.map((card) => ({
      ...card,
      front: card.front.map((ref) => ({ ...ref })),
      back: card.back.map((ref) => ({ ...ref })),
    })),
  );
  const [activeCard, setActiveCard] = useState(0);
  const [previewSide, setPreviewSide] = useState<'front' | 'back'>('front');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const active = cardTemplates[activeCard] || null;
  const fieldMap = useMemo(() => new Map(fields.map((field) => [field.key, field])), [fields]);

  function updateField(index: number, patch: Partial<FlashcardField>) {
    const previous = fields[index];
    if (!previous) return;
    setFields((current) => current.map((field, i) => (i === index ? { ...field, ...patch } : field)));

    if (patch.key !== undefined && patch.key !== previous.key) {
      const nextKey = patch.key;
      setCardTemplates((current) =>
        current.map((card) => ({
          ...card,
          front: card.front.map((ref) => (ref.field === previous.key ? { ...ref, field: nextKey } : ref)),
          back: card.back.map((ref) => (ref.field === previous.key ? { ...ref, field: nextKey } : ref)),
        })),
      );
    }

    if (patch.type !== undefined && patch.type !== previous.type) {
      const targetKey = patch.key ?? previous.key;
      const display = displayForType(patch.type);
      setCardTemplates((current) =>
        current.map((card) => ({
          ...card,
          front: card.front.map((ref) => (ref.field === targetKey ? { ...ref, display } : ref)),
          back: card.back.map((ref) => (ref.field === targetKey ? { ...ref, display } : ref)),
        })),
      );
    }
  }

  function removeField(index: number) {
    const removed = fields[index];
    if (!removed) return;
    setFields((current) => current.filter((_, i) => i !== index));
    setCardTemplates((current) =>
      current.map((card) => ({
        ...card,
        front: card.front.filter((ref) => ref.field !== removed.key),
        back: card.back.filter((ref) => ref.field !== removed.key),
      })),
    );
    setError('');
  }

  function addField() {
    setFields((current) => [...current, newField(current)]);
    setError('');
  }

  function updateCard(index: number, patch: Partial<FlashcardCardTemplate>) {
    setCardTemplates((current) => current.map((card, i) => (i === index ? { ...card, ...patch } : card)));
  }

  function removeCard(index: number) {
    if (cardTemplates.length <= 1) {
      setError('至少保留一个卡片模板。');
      return;
    }
    const next = cardTemplates.filter((_, i) => i !== index);
    setCardTemplates(next);
    setActiveCard(Math.min(activeCard, next.length - 1));
    setError('');
  }

  function addCard() {
    const next = newCardTemplate(cardTemplates);
    setCardTemplates((current) => [...current, next]);
    setActiveCard(cardTemplates.length);
    setError('');
  }

  function setActiveEnabled(enabled: boolean) {
    if (!active) return;
    if (!enabled && cardTemplates.filter((card) => card.enabled).length <= 1) {
      setError('至少保留一个启用的卡片模板。');
      return;
    }
    updateCard(activeCard, { enabled });
    setError('');
  }

  function toggleField(side: 'front' | 'back', field: FlashcardField) {
    if (!active) return;
    const refs = active[side];
    const exists = refs.some((ref) => ref.field === field.key);
    if (exists && refs.length <= 1) {
      setError(`${side === 'front' ? '正面' : '背面'}至少保留一个字段。`);
      return;
    }
    const nextRefs = exists ? refs.filter((ref) => ref.field !== field.key) : [...refs, refFor(field)];
    updateCard(activeCard, { [side]: nextRefs });
    setError('');
  }

  function previewCard(): FlashcardCard {
    const values: Record<string, string | number | null> = {};
    for (const field of fields) {
      values[field.key] =
        field.default ??
        (field.type === 'image'
          ? ''
          : field.type === 'audio'
            ? ''
            : field.type === 'number'
              ? 12
              : field.type === 'date'
                ? '2026-12-09'
                : field.type === 'formula'
                  ? '$a^2 + b^2 = c^2$'
                  : `${field.label}示例`);
    }
    return {
      id: 'preview',
      noteId: 'preview',
      deckId: deck?.id || '',
      cardTemplateId: active?.id || 'preview',
      noteExternalId: 'preview',
      fields: values,
      tags: [],
      templateName: active?.name || '预览',
      front: active?.front || [],
      back: active?.back || [],
      state: 0,
      due: null,
      stability: 0,
      difficulty: 0,
      reps: 0,
      lapses: 0,
      suspended: false,
    };
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        name,
        fields: fields.map((field) => ({
          ...field,
          key: field.key.trim(),
          label: field.label.trim() || field.key.trim(),
        })),
        cardTemplates: cardTemplates.map((card) => ({
          ...card,
          front: card.front.filter((ref) => fieldMap.has(ref.field)),
          back: card.back.filter((ref) => fieldMap.has(ref.field)),
        })),
      };
      const result = await flashcardApi.updateTemplate(template.id, payload);
      onSaved(result.template);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存模板失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fc-template-workbench">
      <div className="fc-template-top">
        <div className="fc-template-top-main">
          <button className="ghost small" type="button" onClick={onBack}>
            <Icon name="chevronLeft" className="sm" />返回词书
          </button>
          <div className="fc-template-top-copy">
            <span className="kicker"><Icon name="layers" className="sm" />模板工作台</span>
            <div className="fc-template-heading">
              <h1>{deck?.name || template.name}</h1>
              <span className="fc-template-name-pill">{name || '未命名模板'}</span>
            </div>
            <p>字段定义内容，卡片模板决定正反面的问法。</p>
          </div>
        </div>
        <div className="fc-template-top-actions">
          <button className="btn primary" type="button" onClick={() => void save()} disabled={busy}>
            <Icon name="check" className="sm" />{busy ? '保存中…' : '保存模板'}
          </button>
        </div>
      </div>

      {error ? <div className="fc-form-error">{error}</div> : null}

      <div className="fc-template-grid">
        <section className="fc-work-panel fc-fields-work">
          <div className="fc-work-head">
            <div><h2>字段定义</h2><p>一条笔记可以保存哪些内容</p></div>
            <span className="fc-work-count">{fields.length}</span>
          </div>
          <div className="fc-work-body">
            <label className="fc-work-name">
              <span>模板名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="给模板起一个名字" />
            </label>

            <div className="fc-field-stack">
              {fields.map((field, index) => (
                <div className="fc-field-card" key={`field-${index}`}>
                  <div className="fc-field-card-top">
                    <span className="fc-field-num">{String(index + 1).padStart(2, '0')}</span>
                    <input
                      className="fc-field-label-input"
                      value={field.label}
                      onChange={(event) => updateField(index, { label: event.target.value })}
                      aria-label="字段名称"
                      placeholder="字段名称"
                    />
                    <select
                      className="fc-field-type-select"
                      value={field.type}
                      onChange={(event) => updateField(index, { type: event.target.value as FlashcardFieldType })}
                      aria-label="字段类型"
                    >
                      {Object.entries(FIELD_TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                    <button className="fc-field-remove" type="button" onClick={() => removeField(index)} aria-label="删除字段">
                      <Icon name="trash" className="sm" />
                    </button>
                  </div>
                  <div className="fc-field-card-bottom">
                    <label className="fc-key-line">
                      <span>key</span>
                      <input
                        className="fc-field-key-input"
                        value={field.key}
                        onChange={(event) => updateField(index, { key: event.target.value })}
                        aria-label="字段 key"
                      />
                    </label>
                    <label className="fc-required-check">
                      <input
                        type="checkbox"
                        checked={Boolean(field.required)}
                        onChange={(event) => updateField(index, { required: event.target.checked })}
                      />
                      必填
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <button className="fc-add-row" type="button" onClick={addField}>
              <Icon name="plus" className="sm" />添加字段
            </button>
          </div>
        </section>

        <section className="fc-work-panel fc-card-work">
          <div className="fc-work-head">
            <div><h2>卡片模板</h2><p>一条笔记可以生成多张不同问法的卡片</p></div>
            <button className="fc-work-add" type="button" onClick={addCard}>
              <Icon name="plus" className="sm" />新建
            </button>
          </div>
          <div className="fc-work-body">
            <div className="fc-card-tabs">
              {cardTemplates.map((card, index) => (
                <button
                  key={card.id}
                  type="button"
                  className={`fc-card-tab ${index === activeCard ? 'active' : ''}`.trim()}
                  onClick={() => setActiveCard(index)}
                >
                  <i className={card.enabled ? 'on' : ''} />
                  {card.name || '未命名卡片'}
                </button>
              ))}
            </div>

            {active ? (
              <div className="fc-card-def">
                <div className="fc-card-def-head">
                  <input
                    className="fc-card-name-input"
                    value={active.name}
                    onChange={(event) => updateCard(activeCard, { name: event.target.value })}
                    aria-label="卡片模板名称"
                    placeholder="卡片模板名称"
                  />
                  <label className="fc-enable-check">
                    <input
                      type="checkbox"
                      checked={active.enabled}
                      onChange={(event) => setActiveEnabled(event.target.checked)}
                    />
                    启用
                  </label>
                  <button className="fc-field-remove" type="button" onClick={() => removeCard(activeCard)} aria-label="删除卡片模板">
                    <Icon name="trash" className="sm" />
                  </button>
                </div>

                <div className="fc-field-map">
                  <div className="fc-field-map-head">
                    <span>字段</span>
                    <span>正面</span>
                    <span>背面</span>
                  </div>
                  {fields.map((field) => {
                    const onFront = active.front.some((ref) => ref.field === field.key);
                    const onBack = active.back.some((ref) => ref.field === field.key);
                    return (
                      <div className="fc-field-map-row" key={field.key}>
                        <div className="fc-field-map-name">
                          <strong>{field.label || field.key}</strong>
                          <small>{FIELD_TYPE_LABELS[field.type]}</small>
                        </div>
                        <button
                          className={`fc-side-btn ${onFront ? 'on' : ''}`.trim()}
                          type="button"
                          aria-pressed={onFront}
                          onClick={() => toggleField('front', field)}
                        >
                          {onFront ? <Icon name="check" className="sm" /> : null}
                          正面
                        </button>
                        <button
                          className={`fc-side-btn ${onBack ? 'on' : ''}`.trim()}
                          type="button"
                          aria-pressed={onBack}
                          onClick={() => toggleField('back', field)}
                        >
                          {onBack ? <Icon name="check" className="sm" /> : null}
                          背面
                        </button>
                      </div>
                    );
                  })}
                </div>

                <p className="fc-map-hint">点击「正面」或「背面」加入字段；同一字段可以同时出现在两面。</p>
              </div>
            ) : (
              <div className="fc-empty-inline">还没有卡片模板，先添加一个。</div>
            )}
          </div>
        </section>

        <section className="fc-work-panel fc-preview-work">
          <div className="fc-work-head">
            <div><h2>卡片预览</h2><p>使用示例内容检查排布</p></div>
            <div className="fc-preview-tabs">
              <button className={previewSide === 'front' ? 'active' : ''} type="button" onClick={() => setPreviewSide('front')}>正面</button>
              <button className={previewSide === 'back' ? 'active' : ''} type="button" onClick={() => setPreviewSide('back')}>背面</button>
            </div>
          </div>
          <div className="fc-work-body fc-preview-body">
            {active ? (
              <>
                <div className={`fc-template-preview ${previewSide}`}>
                  <FlashcardFace
                    card={previewCard()}
                    side={previewSide}
                    fields={fields}
                    deckId={deck?.id || ''}
                    showFrontPrompt={previewSide === 'back'}
                    showEmptyHint={false}
                    showFieldLabels={previewSide === 'back'}
                  />
                </div>
                <p className="fc-preview-note">这里使用示例内容，实际复习时会替换为笔记中的真实字段。</p>
              </>
            ) : (
              <p className="fc-muted">添加卡片模板后可预览。</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
