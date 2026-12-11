import { useMemo, useState } from 'react';
import { flashcardApi } from '../api';
import type { FlashcardCard, FlashcardDeck, FlashcardField, FlashcardNote, FlashcardTemplate } from '../api';
import { Icon } from '../Icon';
import { Modal } from './Modal';
import { RichText } from './RichText';

function assetUrl(deckId: string, value: string) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/api/') || raw.startsWith('data:')) return raw;
  return `/api/flashcards/assets/${encodeURIComponent(deckId)}/${encodeURIComponent(raw)}`;
}

function initialValues(template: FlashcardTemplate, note?: FlashcardNote | null) {
  const result: Record<string, string | number | null> = note?.fields ? { ...note.fields } : {};
  for (const field of template.fields) {
    const value = note?.fields?.[field.key];
    result[field.key] = value == null ? (field.default ?? '') : value;
  }
  return result;
}

export function FlashcardNoteForm({
  deck,
  template,
  note,
  card,
  onClose,
  onSaved,
}: {
  deck: FlashcardDeck;
  template: FlashcardTemplate;
  note?: FlashcardNote | null;
  card?: FlashcardCard | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<Record<string, string | number | null>>(() => initialValues(template, note));
  const [tags, setTags] = useState((note?.tags || []).join('，'));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState('');

  const isCardMode = Boolean(card);
  const title = isCardMode ? '编辑卡片' : note ? '编辑笔记' : '添加笔记';
  const fieldTypes = useMemo(() => new Map(template.fields.map((field) => [field.key, field])), [template.fields]);
  const visibleFields = useMemo(() => {
    if (!card) return template.fields;
    const keys = [...new Set([...card.front, ...card.back].map((ref) => ref.field))];
    return keys
      .map((key) => template.fields.find((field) => field.key === key))
      .filter((field): field is FlashcardField => Boolean(field));
  }, [card, template.fields]);

  function setValue(key: string, value: string | number | null) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function upload(field: FlashcardField, file: File | null) {
    if (!file) return;
    setUploading(field.key);
    setError('');
    try {
      const result = await flashcardApi.uploadAssets(deck.id, [file]);
      const asset = result.assets[0];
      if (asset) setValue(field.key, asset.filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(null);
    }
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const payload = {
        fields: values,
        tags: tags.split(/[，,]/).map((tag) => tag.trim()).filter(Boolean),
      };
      if (note) await flashcardApi.updateNote(note.id, payload);
      else await flashcardApi.createNote(deck.id, payload);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      subtitle={card ? `${deck.name} · ${card.templateName}` : deck.name}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={busy}>取消</button>
          <button className="primary" type="button" onClick={() => void save()} disabled={busy || Boolean(uploading)}>
            {busy ? '保存中…' : isCardMode ? '保存卡片' : '保存笔记'}
          </button>
        </>
      }
    >
      <div className="fc-note-form">
        {error ? <div className="fc-form-error">{error}</div> : null}
        {isCardMode ? (
          <p className="fc-card-edit-hint">正在编辑这张卡片显示的内容；标签和其他字段可在词书详情中修改。</p>
        ) : null}
        {visibleFields.map((field) => {
          const value = values[field.key];
          const textValue = value == null ? '' : String(value);
          return (
            <label className={`fc-form-field ${field.type === 'longtext' ? 'wide' : ''}`} key={field.key}>
              <span className="fc-form-label">
                {field.label}
                {field.required ? <em>*</em> : null}
                <small>{field.key}</small>
              </span>
              {field.type === 'longtext' || field.type === 'formula' ? (
                <textarea
                  className={field.type === 'formula' ? 'mono' : ''}
                  rows={field.type === 'formula' ? 4 : 5}
                  value={textValue}
                  onChange={(event) => setValue(field.key, event.target.value)}
                  placeholder={field.type === 'formula' ? '支持 $...$ 或 $$...$$' : field.help || '请输入内容'}
                />
              ) : field.type === 'image' || field.type === 'audio' ? (
                <span className="fc-asset-field">
                  {textValue ? (
                    field.type === 'image' ? (
                      <img className="fc-asset-preview" src={assetUrl(deck.id, textValue)} alt={field.label} />
                    ) : (
                      <audio className="fc-asset-audio" controls preload="none" src={assetUrl(deck.id, textValue)} />
                    )
                  ) : (
                    <span className="fc-asset-empty">
                      <Icon name={field.type === 'image' ? 'image' : 'volume'} />
                      尚未选择{field.type === 'image' ? '图片' : '音频'}
                    </span>
                  )}
                  <span className="fc-asset-actions">
                    <label className="btn small">
                      {uploading === field.key ? '上传中…' : textValue ? '替换' : '上传'}
                      <input
                        type="file"
                        accept={field.type === 'image' ? 'image/*' : 'audio/*'}
                        hidden
                        onChange={(event) => {
                          void upload(field, event.target.files?.[0] || null);
                          event.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {textValue ? (
                      <button className="ghost small" type="button" onClick={() => setValue(field.key, '')}>移除</button>
                    ) : null}
                  </span>
                </span>
              ) : (
                <input
                  type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                  value={textValue}
                  onChange={(event) => setValue(field.key, event.target.value)}
                  placeholder={field.help || `请输入${field.label}`}
                />
              )}
              {field.help ? <span className="fc-field-help">{field.help}</span> : null}
            </label>
          );
        })}
        {!isCardMode ? (
          <label className="fc-form-field wide">
            <span className="fc-form-label">标签<small>用逗号分隔</small></span>
            <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="例如：CET-6，动词" />
          </label>
        ) : null}
        {!isCardMode ? (
          <div className="fc-note-preview">
            <div className="fc-preview-label">内容预览</div>
            {template.fields.map((field) => {
              const value = values[field.key];
              if (value == null || String(value).trim() === '') return null;
              return (
                <div className="fc-preview-row" key={field.key}>
                  <b>{field.label}</b>
                  <span>
                    {field.type === 'formula' || field.type === 'longtext' ? (
                      <RichText text={String(value)} />
                    ) : field.type === 'image' ? (
                      <img className="fc-preview-image" src={assetUrl(deck.id, String(value))} alt={field.label} />
                    ) : field.type === 'audio' ? (
                      <audio controls preload="none" src={assetUrl(deck.id, String(value))} />
                    ) : (
                      String(value)
                    )}
                  </span>
                </div>
              );
            })}
            {!template.fields.some((field) => values[field.key] != null && String(values[field.key]).trim() !== '') ? (
              <p className="fc-muted">填写字段后会在这里预览。</p>
            ) : null}
          </div>
        ) : null}
        {fieldTypes.size === 0 ? <p className="fc-muted">模板还没有字段，请先到模板工作台添加字段。</p> : null}
      </div>
    </Modal>
  );
}
