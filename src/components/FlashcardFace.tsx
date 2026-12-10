import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react';
import { RichText } from './RichText';
import { Icon } from '../Icon';
import type { FlashcardCard, FlashcardField, FlashcardFieldRef } from '../api';

function assetUrl(deckId: string, value: string) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/api/') || raw.startsWith('data:')) return raw;
  return `/api/flashcards/assets/${encodeURIComponent(deckId)}/${encodeURIComponent(raw)}`;
}

function AudioButton({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
  }, [src]);

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      setPlaying(true);
      void audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
      audio.currentTime = 0;
      setPlaying(false);
    }
  }

  return (
    <button
      className={`fc-audio-btn ${playing ? 'playing' : ''}`.trim()}
      type="button"
      onClick={toggle}
      aria-label="播放发音"
    >
      <Icon name="volume" className="sm" />
      <span>{playing ? '播放中' : '发音'}</span>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        hidden
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </button>
  );
}

function displayFor(ref: FlashcardFieldRef, field?: FlashcardField) {
  if (ref.display) return ref.display;
  if (field?.type === 'image' || field?.type === 'audio' || field?.type === 'formula') return field.type;
  return 'text';
}

function FieldValue({
  ref,
  field,
  value,
  deckId,
}: {
  ref: FlashcardFieldRef;
  field?: FlashcardField;
  value: unknown;
  deckId: string;
}) {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value);
  const display = displayFor(ref, field);
  const isCjk = /[\u3400-\u9fff]/.test(text);
  const listLines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const isNumberedList = listLines.length >= 2 && listLines.every((line) => /^\d+[.、)．]\s+/.test(line));
  const content = (
    <>
      {ref.prefix ? <span className="fc-ref-affix">{ref.prefix}</span> : null}
      {display === 'image' ? (
        <img className="fc-media-image" src={assetUrl(deckId, text)} alt={field?.label || '图片'} loading="lazy" />
      ) : display === 'audio' ? (
        <AudioButton src={assetUrl(deckId, text)} />
      ) : display === 'formula' || /(\$\$|\\\[|\\\(|(?<!\\)\$)/.test(text) ? (
        <span className="fc-rich-text">
          <RichText text={text} />
        </span>
      ) : isNumberedList ? (
        <span className={`fc-field-value fc-numbered-lines ${field?.type === 'longtext' ? 'long' : ''}`.trim()}>
          {listLines.map((line, index) => {
            const match = line.match(/^(\d+[.、)．])\s*(.*)$/);
            return match ? (
              <Fragment key={index}>
                <span className="fc-numbered-mark">{match[1]}</span>
                <span className="fc-numbered-text">{match[2]}</span>
              </Fragment>
            ) : (
              <span className="fc-numbered-text" key={index}>{line}</span>
            );
          })}
        </span>
      ) : (
        <span className={`fc-field-value ${field?.type === 'longtext' ? 'long' : ''} ${isCjk ? 'fc-field-cjk' : ''}`.trim()}>{text}</span>
      )}
      {ref.suffix ? <span className="fc-ref-affix">{ref.suffix}</span> : null}
    </>
  );
  return <div className={`fc-field fc-field-${display}`}>{content}</div>;
}

export function FlashcardFace({
  card,
  side,
  fields,
  deckId,
  showFrontPrompt = false,
  showEmptyHint = true,
  showFieldLabels = false,
}: {
  card: FlashcardCard;
  side: 'front' | 'back';
  fields: FlashcardField[];
  deckId?: string;
  showFrontPrompt?: boolean;
  showEmptyHint?: boolean;
  showFieldLabels?: boolean;
}) {
  const fieldMap = new Map(fields.map((field) => [field.key, field]));
  const refs = side === 'front' ? card.front : card.back;
  const posField = fields.find(
    (field) => field.key === 'part_of_speech' || field.key === 'pos' || field.label === '词性',
  );
  const posValue = posField ? String(card.fields[posField.key] || '').trim() : '';
  const isMeaningRef = (ref: FlashcardFieldRef) => {
    const field = fieldMap.get(ref.field);
    return field?.key === 'meaning' || field?.label === '释义';
  };
  const hasMeaning = refs.some(isMeaningRef);
  const recapRefs = card.front.filter((ref) => ref.field !== posField?.key);
  const contentRefs =
    hasMeaning && posField
      ? refs.filter((ref) => ref.field !== posField.key)
      : refs;
  const mediaRefs =
    side === 'back'
      ? contentRefs.filter((ref) => displayFor(ref, fieldMap.get(ref.field)) === 'image')
      : [];
  const textRefs =
    side === 'back'
      ? contentRefs.filter((ref) => displayFor(ref, fieldMap.get(ref.field)) !== 'image')
      : contentRefs;

  function renderRef(ref: FlashcardFieldRef) {
    const field = fieldMap.get(ref.field);
    const showPos = Boolean(posValue && isMeaningRef(ref));
    const isMeaning = isMeaningRef(ref);
    return (
      <div className={`fc-answer-field ${showPos ? 'fc-answer-with-pos' : ''} ${isMeaning ? 'fc-answer-meaning' : ''}`.trim()} key={`${side}-${ref.field}`}>
        {showFieldLabels && field ? <div className="fc-field-label">{field.label}</div> : null}
        {showPos ? (
          <div className="fc-meaning-line">
            <span className="fc-pos-badge">{posValue}</span>
            <FieldValue
              ref={ref}
              field={field}
              value={card.fields[ref.field]}
              deckId={deckId || card.deckId}
            />
          </div>
        ) : (
          <FieldValue
            ref={ref}
            field={field}
            value={card.fields[ref.field]}
            deckId={deckId || card.deckId}
          />
        )}
      </div>
    );
  }

  const frontPrompt =
    side === 'back' && showFrontPrompt ? (
      <div className="fc-front-recap">
        <div className="fc-recap-label">正面</div>
        <div className="fc-recap-content">
          {recapRefs.map((ref) => (
            <FieldValue
              key={`recap-${ref.field}`}
              ref={ref}
              field={fieldMap.get(ref.field)}
              value={card.fields[ref.field]}
              deckId={deckId || card.deckId}
            />
          ))}
        </div>
      </div>
    ) : null;

  return (
    <div className={`fc-face-content fc-face-${side}`}>
      {frontPrompt}
      <div className={`fc-back-layout ${mediaRefs.length ? 'has-media' : ''}`.trim()}>
        <div className="fc-answer-fields">
          {textRefs.map(renderRef)}
        </div>
        {mediaRefs.length ? <div className="fc-back-media">{mediaRefs.map(renderRef)}</div> : null}
      </div>
      {showEmptyHint && refs.some((ref) => card.fields[ref.field] == null || String(card.fields[ref.field]).trim() === '') ? (
        <div className="fc-empty-fields">部分字段为空</div>
      ) : null}
    </div>
  );
}
