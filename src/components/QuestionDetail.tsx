import { useState, type SyntheticEvent } from 'react';
import { practiceApi, type PracticeQuestion } from '../api';
import { FORMAT_LABEL, correctAnswerText, displayAnswer } from '../quiz';
import { Icon } from '../Icon';
import { Modal } from './Modal';
import { RichText } from './RichText';

function applyIntrinsicSize(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.getBoundingClientRect().width > 0) return;
  if (!image.naturalWidth || !image.naturalHeight) return;
  image.width = image.naturalWidth;
  image.height = image.naturalHeight;
}

function versionedImageSrc(src: string) {
  if (!/\.svg(?:$|\?)/i.test(src)) return src;
  return `${src}${src.includes('?') ? '&' : '?'}v=2`;
}

export function QuestionImages({
  images,
  link = true,
  compact = false,
}: {
  images?: { src: string; alt?: string }[];
  link?: boolean;
  compact?: boolean;
}) {
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  if (!images?.length) return null;
  return (
    <>
      <div className={`question-images ${compact ? 'compact' : ''}`}>
        {images.map((image, index) =>
          link ? (
            <button
              type="button"
              className="image-open"
              key={`${image.src}-${index}`}
              onClick={() => setPreview({ src: versionedImageSrc(image.src), alt: image.alt || `题目图片 ${index + 1}` })}
            >
              <img src={versionedImageSrc(image.src)} alt={image.alt || `题目图片 ${index + 1}`} loading="lazy" onLoad={applyIntrinsicSize} />
            </button>
          ) : (
            <span className="question-image-plain" key={`${image.src}-${index}`}>
              <img src={versionedImageSrc(image.src)} alt={image.alt || `题目图片 ${index + 1}`} loading="lazy" onLoad={applyIntrinsicSize} />
            </span>
          ),
        )}
      </div>
      {preview ? (
        <div className="image-lightbox" onClick={() => setPreview(null)} role="presentation">
          <button type="button" className="image-lightbox-close" onClick={() => setPreview(null)} aria-label="关闭图片">
            <Icon name="close" />
          </button>
          <img src={preview.src} alt={preview.alt} onClick={(event) => event.stopPropagation()} onLoad={applyIntrinsicSize} />
        </div>
      ) : null}
    </>
  );
}

export function QuestionDetail({
  question,
  onClose,
  onChanged,
}: {
  question: PracticeQuestion;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [favorite, setFavorite] = useState(question.state.favorite);
  const [note, setNote] = useState(question.state.note);
  const [busy, setBusy] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteNotice, setNoteNotice] = useState('');

  async function saveNote() {
    setNoteBusy(true);
    setNoteNotice('');
    try {
      const result = await practiceApi.updateState(question.id, { note });
      setNote(result.state.note);
      setNoteNotice('笔记已保存');
      onChanged?.();
    } catch {
      setNoteNotice('保存失败');
    } finally {
      setNoteBusy(false);
    }
  }

  async function toggleFavorite() {
    setBusy(true);
    try {
      const result = await practiceApi.toggleFavorite(question.id, !favorite);
      setFavorite(result.favorite);
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`${question.externalId} · ${question.type}`}
      subtitle={`${question.bankName} · ${FORMAT_LABEL[question.format] || question.format} · ${question.chapter}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="ghost" onClick={() => void toggleFavorite()} disabled={busy}>
            <Icon name="star" className={`sm ${favorite ? 'is-active' : ''}`} />
            {favorite ? '取消收藏' : '收藏'}
          </button>
          <button className="primary" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      <div className="question-detail">
        <div className="detail-meta">
          {question.state.attemptCount ? <span className="done-badge">已做</span> : null}
          {question.state.wrongCount ? <span className="badge red">错 {question.state.wrongCount} 次</span> : null}
          {favorite ? <span className="badge amber">已收藏</span> : null}
          {question.source?.raw ? <span className="hint">{String(question.source.raw)}</span> : null}
        </div>
        <div className="detail-stem"><RichText text={question.stem} /></div>
        <QuestionImages images={question.images} />
        {question.options.length ? (
          <div className={`detail-options ${question.options.some((option) => option.images?.length) ? 'image-options' : ''}`}>
            {question.options.map((option) => {
              const correct = Array.isArray(question.answer)
                ? question.answer.includes(option.key)
                : question.answer === option.key;
              return (
                <div className={`detail-option ${correct ? 'correct' : ''}`} key={option.key}>
                  <span>{option.key}</span>
                  <div>
                    {option.text ? <p><RichText text={option.text} /></p> : null}
                    <QuestionImages images={option.images} />
                  </div>
                  {correct ? <Icon name="check" className="sm" /> : null}
                </div>
              );
            })}
          </div>
        ) : null}
        <div className="detail-answer">
          <span>正确答案</span>
          <b>{correctAnswerText(question)}</b>
          {question.state.lastAnswer != null ? (
            <small>上次作答：{displayAnswer(question, question.state.lastAnswer)}</small>
          ) : null}
        </div>
        {question.referenceAnswer ? (
          <div className="reference-box">
            <h4>参考答案</h4>
            <p><RichText text={question.referenceAnswer} /></p>
            {question.rubric.length ? (
              <ul>
                {question.rubric.map((item, index) => (
                  <li key={index}>
                    <RichText text={item.point} />（{item.score} 分）
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {question.analysis ? (
          <div className="detail-analysis">
            <h4>解析</h4>
            <p><RichText text={question.analysis} /></p>
          </div>
        ) : null}
        <QuestionImages images={question.analysisImages} />
        <div className="detail-note">
          <div className="note-head">
            <h4>我的笔记</h4>
            {noteNotice ? (
              <span className={`note-notice ${noteNotice === '保存失败' ? 'error' : ''}`}>
                {noteNotice}
                <button type="button" className="error-close" onClick={() => setNoteNotice('')} aria-label="关闭提示">
                  <Icon name="close" className="sm" />
                </button>
              </span>
            ) : null}
          </div>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder="记录思路、易错点或记忆方法…"
          />
          <button type="button" className="ghost small" onClick={() => void saveNote()} disabled={noteBusy}>
            {noteBusy ? '保存中…' : '保存笔记'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
