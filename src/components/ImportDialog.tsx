import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  importApi,
  type Bank,
  type ImportCommitResult,
  type ImportGroupOverride,
  type ImportGroupPreview,
  type ImportPreview,
} from '../api';
import { Icon } from '../Icon';
import { Modal } from './Modal';
import { ErrorBar } from './ErrorBar';
import { RichText } from './RichText';

type FileWithPath = File & { webkitRelativePath?: string };
type Override = Required<Pick<ImportGroupOverride, 'key'>> & {
  action: ImportGroupPreview['action'];
  targetBankId: string | null;
  name: string;
  subject: string;
  module: string;
  description: string;
  prefix: string;
};

const FORMAT_LABEL: Record<string, string> = {
  single: '单选',
  multiple: '多选',
  truefalse: '判断',
  fill: '填空',
  matching: '匹配',
  sorting: '排序',
  subjective: '主观',
};

function overrideFor(group: ImportGroupPreview): Override {
  return {
    key: group.key,
    action: group.action,
    targetBankId: group.targetBankId,
    name: group.name,
    subject: group.subject,
    module: group.module,
    description: group.description,
    prefix: group.prefix,
  };
}

export function ImportDialog({
  bank,
  onClose,
  onDone,
}: {
  bank: Bank | null;
  onClose: () => void;
  onDone: (result: ImportCommitResult) => void;
}) {
  const [tab, setTab] = useState<'folder' | 'files'>('folder');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [status, setStatus] = useState<'idle' | 'analyzing' | 'committing'>('idle');
  const [error, setError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [selectedCount, setSelectedCount] = useState(0);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jobRef = useRef('');
  const committedRef = useRef(false);

  useEffect(() => {
    const folderInput = folderInputRef.current;
    if (folderInput) {
      folderInput.setAttribute('webkitdirectory', '');
      folderInput.setAttribute('directory', '');
    }
    const fileInput = fileInputRef.current;
    if (fileInput) {
      fileInput.removeAttribute('webkitdirectory');
      fileInput.removeAttribute('directory');
    }
  }, [tab]);

  useEffect(
    () => () => {
      if (jobRef.current && !committedRef.current) {
        void importApi.cancel(jobRef.current).catch(() => undefined);
      }
    },
    [],
  );

  const addedTotal = preview?.totals.added || 0;
  const appendOnly = useMemo(
    () => Boolean(preview?.groups.length) && preview!.groups.every((group) => group.action === 'append'),
    [preview],
  );

  async function analyzeFiles(files: File[]) {
    if (!files.length || status !== 'idle') return;
    if (jobRef.current) {
      void importApi.cancel(jobRef.current).catch(() => undefined);
      jobRef.current = '';
    }
    setStatus('analyzing');
    setError('');
    setPreview(null);
    setSelectedCount(files.length);
    try {
      const form = new FormData();
      const paths = files.map((file) => (file as FileWithPath).webkitRelativePath || file.name);
      form.append('relPaths', JSON.stringify(paths));
      if (bank) form.append('targetBankId', bank.id);
      files.forEach((file) => form.append('files', file, file.name));
      const result = await importApi.analyze(form);
      jobRef.current = result.jobId;
      setPreview(result);
      setOverrides(Object.fromEntries(result.groups.map((group) => [group.key, overrideFor(group)])));
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '无法读取题库文件');
    } finally {
      setStatus('idle');
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    void analyzeFiles(files);
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    void analyzeFiles(Array.from(event.dataTransfer.files || []));
  }

  function updateOverride(key: string, patch: Partial<Override>) {
    setOverrides((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  }

  function close() {
    if (jobRef.current && !committedRef.current) {
      void importApi.cancel(jobRef.current).catch(() => undefined);
      jobRef.current = '';
    }
    onClose();
  }

  async function commit() {
    if (!preview || !addedTotal || status !== 'idle') return;
    setStatus('committing');
    setError('');
    try {
      const groups = preview.groups.map((group) => {
        const override = overrides[group.key] || overrideFor(group);
        return {
          key: group.key,
          action: group.action === 'append' ? 'append' : override.action,
          targetBankId: group.targetBankId,
          name: override.name,
          subject: override.subject,
          module: override.module,
          description: override.description,
          prefix: override.prefix,
        };
      });
      const result = await importApi.commit(preview.jobId, groups);
      committedRef.current = true;
      jobRef.current = '';
      onDone(result);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '导入失败');
      setStatus('idle');
    }
  }

  const busy = status !== 'idle';

  return (
    <Modal
      title={bank ? '追加题目' : '导入题库'}
      subtitle={
        bank
          ? `追加到「${bank.name}」 · 重复题目自动跳过`
          : 'Schema v2 · JSONL / JSON / ZIP / Excel (.xlsx) / CSV / 文件夹'
      }
      wide
      onClose={close}
      footer={
        <>
          <button className="ghost" onClick={close}>
            取消
          </button>
          <button className="primary" onClick={() => void commit()} disabled={!preview || !addedTotal || busy}>
            {status === 'committing' ? '正在导入…' : bank ? `追加 ${addedTotal} 题` : `导入 ${addedTotal} 题`}
          </button>
        </>
      }
    >
      <div className="import-modal">
        {bank ? (
          <div className="append-target">
            <Icon name="book" className="sm" />
            <div>
              <strong>追加到：{bank.name}</strong>
              <span>现有 {bank.questionCount} 道题 · 原有题目和作答记录不会被覆盖</span>
            </div>
          </div>
        ) : null}

        <div className="import-spec">
          <div className="import-spec-head">
            <span>导入规范</span>
            <span className="badge">Schema v2</span>
          </div>
          <p>
            每个题库一个文件夹：<b>bank.jsonl</b> + 可选 <b>materials.jsonl</b> + <b>assets/</b>；
            <b>manifest.json</b> 声明题库清单。同名题库会自动追加并跳过重复题，不会覆盖原有内容。
          </p>
        </div>

        <div className="import-tabs">
          <button className={tab === 'folder' ? 'active' : ''} onClick={() => setTab('folder')} type="button">
            <Icon name="folder" className="sm" />
            选择题库文件夹
          </button>
          <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')} type="button">
            <Icon name="upload" className="sm" />
            上传文件
          </button>
        </div>

        {tab === 'folder' ? (
          <>
            <div
              className={`dropzone ${dragActive ? 'drag' : ''}`}
              onClick={() => folderInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={drop}
            >
              <div className="dropzone-icon">
                <Icon name="folder" />
              </div>
              <div>
                <b>点击选择题库文件夹</b>
                <p>manifest.json + */bank.jsonl + materials.jsonl + assets/</p>
              </div>
              <span className="dropzone-action">选择文件夹</span>
              <input key="folder-input" ref={folderInputRef} type="file" multiple hidden onChange={choose} />
            </div>
            <div className="path-box">
              示例结构
              <code>我的题库 / manifest.json</code>
              <code>我的题库 / yanyu / bank.jsonl</code>
              <code>我的题库 / panduan / assets / PD-0001-stem.svg</code>
            </div>
          </>
        ) : (
          <>
            <div
              className={`dropzone ${dragActive ? 'drag' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={drop}
            >
              <div className="dropzone-icon">
                <Icon name="upload" />
              </div>
              <div>
                <b>点击选择题库文件，或拖入此区域</b>
                <p>JSONL / JSON / ZIP / XLSX / CSV，可多选</p>
              </div>
              <span className="dropzone-action">选择文件</span>
              <input
                key="file-input"
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                accept=".jsonl,.json,.zip,.xlsx,.csv"
                onChange={choose}
              />
            </div>
            <div className="path-box">
              图片题请使用文件夹或 ZIP 导入；单独 Excel / CSV 不携带图片。
              <code>manifest.json 不能单独导入，需连同 bank.jsonl 一起选择。</code>
            </div>
          </>
        )}

        {selectedCount ? <p className="import-selected">已选择 {selectedCount} 个文件</p> : null}

        {status === 'analyzing' ? (
          <div className="import-progress">
            <div className="ip-top">
              <span>正在读取并校验题库…</span>
              <span className="spinner" />
            </div>
            <div className="bar">
              <i style={{ width: '42%' }} />
            </div>
          </div>
        ) : null}

        {error ? <ErrorBar message={error} onClose={() => setError('')} /> : null}

        {preview ? (
          <>
            <div className="detect-card">
              <div className="dc-title">
                <span>{appendOnly ? '同名题库追加' : '导入预览'}</span>
                <span className={`badge ${addedTotal ? 'green' : 'amber'}`}>
                  {addedTotal ? `可新增 ${addedTotal} 题` : '没有新增题目'}
                </span>
              </div>
              <div className="dc-meta">
                {preview.totals.groups} 个题库 · {preview.totals.questions} 题
                {preview.totals.duplicates ? ` · 重复跳过 ${preview.totals.duplicates} 题` : ''}
                {preview.totals.renamed ? ` · 题号重命名 ${preview.totals.renamed} 题` : ''}
                {preview.totals.flags ? ` · ${preview.totals.flags} 处待确认` : ' · 数据校验通过'}
              </div>
              <div className="dc-files">
                {preview.files.slice(0, 6).map((file) => (
                  <span key={file}>{file}</span>
                ))}
                {preview.fileCount > 6 ? <span>…另有 {preview.fileCount - 6} 个文件</span> : null}
              </div>
            </div>

            <div className="import-groups">
              {preview.groups.map((group) => {
                const override = overrides[group.key] || overrideFor(group);
                return (
                  <div className="import-bank" key={group.key}>
                    <div className="import-bank-head">
                      <div>
                        <b>{group.name}</b>
                        <span className={`badge ${group.action === 'append' ? 'amber' : 'green'}`}>
                          {group.action === 'append' ? '追加' : '新建'}
                        </span>
                        <span className="badge">{group.questionCount} 题</span>
                      </div>
                      <span className="hint">
                        {group.action === 'append' ? `目标：${group.targetBankName}` : group.sourceBankId}
                      </span>
                    </div>

                    {group.action === 'append' ? (
                      <div className="append-summary">
                        <span className="ok">新增 {group.added} 题</span>
                        <span>重复跳过 {group.duplicates} 题</span>
                        {group.renamed ? <span>题号冲突重命名 {group.renamed} 题</span> : null}
                        <span>原有内容保持不变</span>
                      </div>
                    ) : (
                      <div className="form-grid import-meta-grid">
                        <label>
                          <span>题库名称</span>
                          <input
                            value={override.name}
                            onChange={(event) => updateOverride(group.key, { name: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>学科</span>
                          <input
                            value={override.subject}
                            onChange={(event) => updateOverride(group.key, { subject: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>模块</span>
                          <input
                            value={override.module}
                            onChange={(event) => updateOverride(group.key, { module: event.target.value })}
                          />
                        </label>
                        <label>
                          <span>题号前缀</span>
                          <input
                            value={override.prefix}
                            onChange={(event) =>
                              updateOverride(group.key, {
                                prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12),
                              })
                            }
                          />
                        </label>
                        <label className="full">
                          <span>描述</span>
                          <input
                            value={override.description}
                            onChange={(event) => updateOverride(group.key, { description: event.target.value })}
                            placeholder="可留空"
                          />
                        </label>
                      </div>
                    )}

                    <div className="import-bank-meta">
                      <div className="format-row">
                        {group.formats.map((format) => (
                          <span className={`format-badge format-${format}`} key={format}>
                            {FORMAT_LABEL[format] || format}
                          </span>
                        ))}
                        {group.materialCount ? <span className="format-badge">材料 {group.materialCount}</span> : null}
                      </div>
                      <span className="hint">来源：{group.sourceNames.join('、')}</span>
                    </div>

                    {group.flags.length ? (
                      <div className="import-flags">
                        {group.flags.map((flag) => (
                          <span key={flag.flag}>
                            <Icon name="alert" className="sm" />
                            {flag.label} · {flag.count}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {group.samples.length ? (
                      <div className="import-samples">
                        {group.samples.map((sample) => (
                          <div key={`${sample.externalId}-${sample.stem}`}>
                            <span>{sample.externalId}</span>
                            <p><RichText text={sample.stem || '（无题干）'} /></p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        ) : null}

        <p className="hint import-foot-hint">
          {bank
            ? '追加时只增加新题，重复题自动跳过；不会覆盖原有题库内容。'
            : '导入前可以修改题库名称、学科、模块和描述；原始文件不会被修改。'}
        </p>
      </div>
    </Modal>
  );
}
