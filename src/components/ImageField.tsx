import { useState, type ChangeEvent } from 'react';
import { assetApi, type QuestionImage } from '../api';
import { Icon } from '../Icon';
import { ErrorBar } from './ErrorBar';

export function ImageField({
  bankId,
  images,
  onChange,
  compact = false,
  emptyText = '添加图片',
}: {
  bankId: string;
  images: QuestionImage[];
  onChange: (images: QuestionImage[]) => void;
  compact?: boolean;
  emptyText?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setBusy(true);
    setError('');
    try {
      const result = await assetApi.upload(bankId, files);
      onChange([
        ...images,
        ...result.assets.map((asset) => ({ src: asset.url, alt: asset.name })),
      ]);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '上传图片失败');
    } finally {
      setBusy(false);
    }
  }

  function remove(index: number) {
    onChange(images.filter((_, itemIndex) => itemIndex !== index));
  }

  return (
    <div className={`image-field ${compact ? 'compact' : ''}`}>
      <div className="image-grid">
        {images.map((image, index) => (
          <div className="image-item" key={`${image.src}-${index}`}>
            <button
              type="button"
              className="image-preview-button"
              onClick={() => setPreview({ src: image.src, alt: image.alt || `图片 ${index + 1}` })}
              title="查看图片"
            >
              <img src={image.src} alt={image.alt || `图片 ${index + 1}`} loading="lazy" />
            </button>
            <button type="button" className="image-remove" onClick={() => remove(index)} aria-label="移除图片">
              <Icon name="close" className="sm" />
            </button>
          </div>
        ))}
        <label className={`image-add ${busy ? 'busy' : ''}`}>
          <Icon name={busy ? 'settings' : 'image'} className="sm" />
          <span>{busy ? '上传中' : emptyText}</span>
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" multiple hidden onChange={upload} disabled={busy} />
        </label>
      </div>
      <ErrorBar message={error} onClose={() => setError('')} />
    </div>
  );
}
