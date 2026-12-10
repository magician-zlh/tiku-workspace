import { useState } from 'react';
import { flashcardApi } from '../api';
import type { FlashcardDeck } from '../api';
import { Icon } from '../Icon';
import { Modal } from './Modal';
import { notifyInfo } from '../notify';

export function FlashcardImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<{ decks: number; notes: number; cards: number; updatedDecks: number } | null>(null);

  async function startImport() {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    setSummary(null);
    try {
      const result = await flashcardApi.importFile(file, name.trim() || undefined);
      setSummary(result.summary);
      notifyInfo(
        `导入完成：${result.summary.decks} 本新词书，${result.summary.updatedDecks} 本更新，${result.summary.notes} 条笔记`,
        '导入成功',
        'success',
      );
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="导入词书"
      subtitle="支持 Flashcard Schema v1 词书包 ZIP，或简单 CSV。"
      wide
      onClose={onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={busy}>关闭</button>
          <button className="primary" type="button" onClick={() => void startImport()} disabled={!file || busy}>
            {busy ? '校验并导入中…' : '开始导入'}
          </button>
        </>
      }
    >
      <div className="fc-import">
        <div className="fc-import-notes">
          <p><b>ZIP 词书包</b>：包含 manifest.json、decks.jsonl、templates.jsonl、notes.jsonl 和 assets/。导入前会完整校验，任何错误都不会写入数据。</p>
          <p><b>模板包</b>：不知道该写什么？下载通用模板包，内含英语单词、概念问答、公式三套示例，按示例替换内容后再导入。</p>
          <p><b>CSV</b>：第一行是表头，第一列作为正面，其余列作为背面；可选 note_id、tags 列。CSV 每次创建新词书。</p>
          <p>重复导入同一词书包会按 pack_id / 外部 ID 更新笔记内容，保留已有 FSRS 学习进度。</p>
          <div className="fc-import-links">
            <a className="ghost small" href="/api/flashcards/template-pack" download>下载通用模板包（3 套示例）</a>
            <a className="ghost small" href="/api/flashcards/import-template.csv" download>下载 CSV 示例表头</a>
          </div>
        </div>
        <label className="fc-import-drop">
          <Icon name="upload" />
          <b>{file ? file.name : '选择词书包 ZIP 或 CSV'}</b>
          <span>{file ? `${(file.size / 1024).toFixed(1)} KB` : '点击选择文件'}</span>
          <input
            type="file"
            accept=".zip,.csv,application/zip,text/csv"
            hidden
            onChange={(event) => {
              setFile(event.target.files?.[0] || null);
              setSummary(null);
              setError('');
            }}
          />
        </label>
        <label className="fc-form-field">
          <span className="fc-form-label">CSV 词书名称<small>可选</small></span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="不填则使用文件名" />
        </label>
        {error ? <div className="fc-form-error">{error}</div> : null}
        {summary ? (
          <div className="fc-import-summary">
            <Icon name="checkCircle" />
            <div>
              <b>导入完成</b>
              <span>新增 {summary.decks} 本词书 · 更新 {summary.updatedDecks} 本 · 新增 {summary.notes} 条笔记 · 生成 {summary.cards} 张卡片</span>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function FlashcardExportModal({
  deck,
  onClose,
}: {
  deck: FlashcardDeck;
  onClose: () => void;
}) {
  const [includeProgress, setIncludeProgress] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function download() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const blob = await flashcardApi.exportDeck(deck.id, includeProgress);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${deck.name || 'flashcard-deck'}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notifyInfo('词书包已导出', '导出成功', 'success');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导出失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="导出词书"
      subtitle={deck.name}
      onClose={onClose}
      footer={
        <>
          <button className="ghost" type="button" onClick={onClose} disabled={busy}>取消</button>
          <button className="primary" type="button" onClick={() => void download()} disabled={busy}>
            {busy ? '打包中…' : '导出 ZIP'}
          </button>
        </>
      }
    >
      <div className="fc-export">
        <p>导出包含模板、笔记和图片/音频资源，可在其他设备导入。</p>
        <label className="fc-check-line">
          <input type="checkbox" checked={includeProgress} onChange={(event) => setIncludeProgress(event.target.checked)} />
          <span>包含 FSRS 学习进度<small>用于换设备时完整迁移；分享给他人时建议不勾选。</small></span>
        </label>
        {error ? <div className="fc-form-error">{error}</div> : null}
      </div>
    </Modal>
  );
}
