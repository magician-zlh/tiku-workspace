import { useState, type FormEvent } from 'react';
import { bankApi, type Bank, type Material, type Question, type QuestionImage } from '../api';
import { ImageField } from './ImageField';
import { Modal } from './Modal';
import { ErrorBar } from './ErrorBar';
import { RichText, hasLatex } from './RichText';

const FORMATS = [
  ['single', '单选'],
  ['multiple', '多选'],
  ['truefalse', '判断'],
  ['fill', '填空'],
  ['matching', '匹配'],
  ['sorting', '排序'],
  ['subjective', '主观'],
] as const;

type OptionDraft = { key: string; text: string; images: QuestionImage[] };
type BlankDraft = { id: string; answers: string };
type RubricDraft = { point: string; score: number };

function initialOptions(question?: Question | null): OptionDraft[] {
  if (question?.options?.length) {
    return question.options.map((item) => ({ key: item.key, text: item.text, images: item.images || [] }));
  }
  return ['A', 'B', 'C', 'D'].map((key) => ({ key, text: '', images: [] }));
}

export function QuestionForm({
  bank,
  question,
  material,
  onSaved,
  onClose,
}: {
  bank: Pick<Bank, 'id' | 'name'>;
  question?: Question | null;
  material?: Material | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [externalId, setExternalId] = useState(question?.externalId || '');
  const [type, setType] = useState(question?.type || '未分类');
  const [format, setFormat] = useState(question?.format || 'single');
  const [chapter, setChapter] = useState(question?.chapter || '未分类');
  const [difficulty, setDifficulty] = useState(question?.difficulty || '夯实基础');
  const [tags, setTags] = useState((question?.tags || []).join('，'));
  const [wordLimit, setWordLimit] = useState(question?.wordLimit ? String(question.wordLimit) : '');
  const [stem, setStem] = useState(question?.stem || '');
  const [stemImages, setStemImages] = useState<QuestionImage[]>(question?.images || []);
  const [analysis, setAnalysis] = useState(question?.analysis || '');
  const [analysisImages, setAnalysisImages] = useState<QuestionImage[]>(question?.analysisImages || []);
  const [materialTitle, setMaterialTitle] = useState(material?.title || '');
  const [materialText, setMaterialText] = useState(material?.text || '');
  const [materialImages, setMaterialImages] = useState<QuestionImage[]>(material?.images || []);
  const [options, setOptions] = useState<OptionDraft[]>(initialOptions(question));
  const [singleAnswer, setSingleAnswer] = useState(
    question?.format === 'single' ? String(question.answer || '') : 'A',
  );
  const [multipleAnswer, setMultipleAnswer] = useState<string[]>(
    question?.format === 'multiple' && Array.isArray(question.answer) ? question.answer : [],
  );
  const [trueFalse, setTrueFalse] = useState(
    question?.format === 'truefalse' ? String(Boolean(question.answer)) : 'true',
  );
  const [blanks, setBlanks] = useState<BlankDraft[]>(
    question?.format === 'fill' && question.blanks?.length
      ? question.blanks.map((blank) => ({ id: blank.id, answers: (blank.answers || []).join(' / ') }))
      : [{ id: '1', answers: '' }],
  );
  const [matchingLeft, setMatchingLeft] = useState(
    question?.format === 'matching' ? JSON.stringify(question.left || [], null, 2) : '[\n  {"id":"1","text":""}\n]',
  );
  const [matchingRight, setMatchingRight] = useState(
    question?.format === 'matching' ? JSON.stringify(question.right || [], null, 2) : '[\n  {"id":"A","text":""}\n]',
  );
  const [matchingAnswer, setMatchingAnswer] = useState(
    question?.format === 'matching' ? JSON.stringify(question.answer || {}, null, 2) : '{\n  "1":"A"\n}',
  );
  const [sortingItems, setSortingItems] = useState(
    question?.format === 'sorting'
      ? JSON.stringify(question.items || [], null, 2)
      : '[\n  {"id":"1","text":""},\n  {"id":"2","text":""}\n]',
  );
  const [sortingAnswer, setSortingAnswer] = useState(
    question?.format === 'sorting' && Array.isArray(question.answer) ? question.answer.join(', ') : '1, 2',
  );
  const [referenceAnswer, setReferenceAnswer] = useState(question?.referenceAnswer || '');
  const [rubric, setRubric] = useState<RubricDraft[]>(
    question?.format === 'subjective' && question.rubric?.length
      ? question.rubric.map((item) => ({ point: item.point, score: item.score }))
      : [{ point: '', score: 5 }],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function updateOption(index: number, patch: Partial<OptionDraft>) {
    setOptions((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function addOption() {
    setOptions((current) => [
      ...current,
      { key: String.fromCharCode(65 + current.length), text: '', images: [] },
    ]);
  }

  function removeOption(index: number) {
    setOptions((current) => (current.length <= 2 ? current : current.filter((_, i) => i !== index)));
  }

  function updateBlank(index: number, patch: Partial<BlankDraft>) {
    setBlanks((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function updateRubric(index: number, patch: Partial<RubricDraft>) {
    setRubric((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function buildPayload() {
    const cleanOptions = options.map((item) => ({ key: item.key.trim().toUpperCase(), text: item.text, images: item.images }));
    if (['single', 'multiple'].includes(format)) {
      if (cleanOptions.some((item) => !item.key || (!item.text.trim() && !item.images.length))) {
        throw new Error('请填写选项内容或上传选项图片');
      }
      if (new Set(cleanOptions.map((item) => item.key)).size !== cleanOptions.length) throw new Error('选项字母不能重复');
    }
    let answer: unknown = null;
    let left: Question['left'] = [];
    let right: Question['right'] = [];
    let items: Question['items'] = [];
    let cleanBlanks: Question['blanks'] = [];
    if (format === 'single') {
      if (!cleanOptions.some((item) => item.key === singleAnswer)) throw new Error('请选择单选题答案');
      answer = singleAnswer;
    } else if (format === 'multiple') {
      if (!multipleAnswer.length) throw new Error('请选择多选题答案');
      answer = [...new Set(multipleAnswer)].sort();
    } else if (format === 'truefalse') {
      answer = trueFalse === 'true';
    } else if (format === 'fill') {
      cleanBlanks = blanks
        .map((blank) => ({
          id: String(blank.id).trim(),
          answers: String(blank.answers)
            .split(/[\/|、,，;；]+/)
            .map((item) => item.trim())
            .filter(Boolean),
        }))
        .filter((blank) => blank.id && blank.answers.length);
      if (!cleanBlanks.length) throw new Error('填空题至少需要一个有效空');
    } else if (format === 'matching') {
      left = JSON.parse(matchingLeft) as Question['left'];
      right = JSON.parse(matchingRight) as Question['right'];
      answer = JSON.parse(matchingAnswer);
      if (!Array.isArray(left) || !Array.isArray(right) || !left.length || !right.length) throw new Error('匹配题左右项不能为空');
    } else if (format === 'sorting') {
      items = JSON.parse(sortingItems) as Question['items'];
      const ids = String(sortingAnswer)
        .split(/[,，、\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (!Array.isArray(items) || !items.length || !ids.length) throw new Error('排序项和答案不能为空');
      answer = ids;
    } else if (format === 'subjective') {
      if (!referenceAnswer.trim() && !rubric.some((item) => item.point.trim())) {
        throw new Error('主观题至少需要参考答案或采分点');
      }
      answer = null;
    }
    return {
      externalId: externalId.trim(),
      type: type.trim() || '未分类',
      format,
      chapter: chapter.trim() || '未分类',
      difficulty: difficulty.trim() || null,
      stem,
      images: stemImages,
      analysisImages,
      options: ['single', 'multiple'].includes(format) ? cleanOptions : [],
      answer,
      analysis,
      blanks: cleanBlanks,
      left,
      right,
      items,
      referenceAnswer: referenceAnswer.trim() || null,
      rubric: rubric.filter((item) => item.point.trim()),
      source: question?.source || {},
      tags: tags.split(/[,，、;；]/).map((item) => item.trim()).filter(Boolean),
      wordLimit: Number(wordLimit) > 0 ? Number(wordLimit) : null,
      dimensions: question?.dimensions || [],
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = buildPayload();
      if (question) await bankApi.updateQuestion(question.id, payload);
      else await bankApi.createQuestion(bank.id, payload);
      if (material) {
        await bankApi.updateMaterial(material.id, {
          title: materialTitle.trim(),
          text: materialText,
          images: materialImages,
        });
      }
      onSaved();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存题目失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={question ? `编辑题目 · ${question.externalId}` : '新增题目'}
      subtitle={`${bank.name} · 文本、图片与题型设置`}
      wide
      className="question-editor-modal"
      onClose={onClose}
      footer={
        <>
          <button className="ghost" onClick={onClose}>
            取消
          </button>
          <button className="primary" form="question-form" disabled={busy}>
            {busy ? '正在保存…' : '保存题目'}
          </button>
        </>
      }
    >
      <form id="question-form" className="question-form" onSubmit={submit}>
        <section className="editor-section question-basic-section">
          <div className="section-head">
            <h3>基本信息</h3>
            <span className="hint">题号、题型与分类</span>
          </div>
          <div className="form-grid cols-3">
          <label>
            <span>题号</span>
            <input value={externalId} onChange={(event) => setExternalId(event.target.value)} placeholder="留空自动生成" />
          </label>
          <label>
            <span>知识题型</span>
            <input value={type} onChange={(event) => setType(event.target.value)} placeholder="如 中心理解题" />
          </label>
          <label>
            <span>作答形式</span>
            <select value={format} onChange={(event) => setFormat(event.target.value as Question['format'])}>
              {FORMATS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>章节</span>
            <input value={chapter} onChange={(event) => setChapter(event.target.value)} />
          </label>
          <label>
            <span>难度</span>
            <input value={difficulty} onChange={(event) => setDifficulty(event.target.value)} />
          </label>
          <label>
            <span>标签</span>
            <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="用逗号分隔" />
          </label>
          </div>
        </section>

        {material ? (
          <section className="editor-section material-editor-section">
            <div className="section-head">
              <h3>材料</h3>
              <span className="hint">本篇材料下的所有小题共用，修改会同步</span>
            </div>
            <div className="material-editor-meta">
              <span className="format-badge">材料题</span>
              {material.externalId ? <span className="id-chip">{material.externalId}</span> : null}
            </div>
            <label>
              <span>材料标题</span>
              <input
                value={materialTitle}
                onChange={(event) => setMaterialTitle(event.target.value)}
                placeholder="如 普通题材·夯实基础 第一篇"
              />
            </label>
            <label>
              <span>材料正文</span>
              <textarea
                className="material-text-input"
                value={materialText}
                onChange={(event) => setMaterialText(event.target.value)}
                rows={9}
                placeholder="输入材料正文，支持换行与 LaTeX 公式…"
              />
            </label>
            {hasLatex(materialText) ? (
              <div className="formula-preview">
                <span>公式预览</span>
                <div><RichText text={materialText} /></div>
              </div>
            ) : null}
            <span className="field-caption">材料图片 · 可选，可多张</span>
            <ImageField
              bankId={bank.id}
              images={materialImages}
              onChange={setMaterialImages}
              emptyText="添加材料图片"
            />
          </section>
        ) : null}

        <section className="editor-section">
          <div className="section-head">
            <h3>题干</h3>
            <span className="hint">支持换行；填空可用【1】【2】标记空位</span>
          </div>
          <textarea
            className="stem-input"
            value={stem}
            onChange={(event) => setStem(event.target.value)}
            rows={6}
            placeholder="输入题目题干…"
          />
          {hasLatex(stem) ? (
            <div className="formula-preview">
              <span>公式预览</span>
              <div><RichText text={stem} /></div>
            </div>
          ) : null}
          <span className="field-caption">题干图片 · 图形推理、资料图表等，可多张</span>
          <ImageField bankId={bank.id} images={stemImages} onChange={setStemImages} emptyText="添加题干图片" />
        </section>

        {['single', 'multiple'].includes(format) ? (
          <section className="editor-section">
            <div className="section-head">
              <h3>选项与答案</h3>
              <button type="button" className="ghost small" onClick={addOption}>
                添加选项
              </button>
            </div>
            <div className="option-editor">
              {options.map((option, index) => (
                <div className="option-edit-block" key={index}>
                  <div className="option-edit-row">
                    <input
                      className="option-key"
                      value={option.key}
                      onChange={(event) => updateOption(index, { key: event.target.value.toUpperCase() })}
                    />
                    <input
                      value={option.text}
                      onChange={(event) => updateOption(index, { text: event.target.value })}
                      placeholder="选项内容；纯图片选项可留空"
                    />
                    <button type="button" className="ghost small" onClick={() => removeOption(index)}>
                      删除
                    </button>
                  </div>
                  <ImageField
                    bankId={bank.id}
                    images={option.images}
                    onChange={(images) => updateOption(index, { images })}
                    compact
                    emptyText="选项图片"
                  />
                </div>
              ))}
            </div>
            {format === 'single' ? (
              <label className="answer-line">
                <span>正确答案</span>
                <select value={singleAnswer} onChange={(event) => setSingleAnswer(event.target.value)}>
                  {options.map((option) => (
                    <option key={option.key}>{option.key}</option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="answer-line">
                <span>正确答案</span>
                <div className="check-row">
                  {options.map((option) => (
                    <label key={option.key}>
                      <input
                        type="checkbox"
                        checked={multipleAnswer.includes(option.key)}
                        onChange={(event) =>
                          setMultipleAnswer((current) =>
                            event.target.checked ? [...current, option.key] : current.filter((key) => key !== option.key),
                          )
                        }
                      />
                      {option.key}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </section>
        ) : null}

        {format === 'truefalse' ? (
          <section className="editor-section">
            <h3>判断答案</h3>
            <select value={trueFalse} onChange={(event) => setTrueFalse(event.target.value)}>
              <option value="true">正确</option>
              <option value="false">错误</option>
            </select>
          </section>
        ) : null}

        {format === 'fill' ? (
          <section className="editor-section">
            <div className="section-head">
              <h3>填空答案</h3>
              <button
                type="button"
                className="ghost small"
                onClick={() => setBlanks((current) => [...current, { id: String(current.length + 1), answers: '' }])}
              >
                添加空
              </button>
            </div>
            {blanks.map((blank, index) => (
              <div className="option-edit-row" key={index}>
                <input
                  className="option-key"
                  value={blank.id}
                  onChange={(event) => updateBlank(index, { id: event.target.value })}
                  placeholder="空号"
                />
                <input
                  value={blank.answers}
                  onChange={(event) => updateBlank(index, { answers: event.target.value })}
                  placeholder="可接受答案，用 / 分隔"
                />
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setBlanks((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)))}
                >
                  删除
                </button>
              </div>
            ))}
          </section>
        ) : null}

        {format === 'matching' ? (
          <section className="editor-section">
            <h3>匹配项目</h3>
            <div className="form-grid cols-3">
              <label>
                <span>左项 JSON</span>
                <textarea value={matchingLeft} onChange={(event) => setMatchingLeft(event.target.value)} rows={6} />
              </label>
              <label>
                <span>右项 JSON</span>
                <textarea value={matchingRight} onChange={(event) => setMatchingRight(event.target.value)} rows={6} />
              </label>
              <label>
                <span>答案 JSON</span>
                <textarea value={matchingAnswer} onChange={(event) => setMatchingAnswer(event.target.value)} rows={6} />
              </label>
            </div>
          </section>
        ) : null}

        {format === 'sorting' ? (
          <section className="editor-section">
            <h3>排序项</h3>
            <div className="form-grid cols-2">
              <label>
                <span>排序项 JSON</span>
                <textarea value={sortingItems} onChange={(event) => setSortingItems(event.target.value)} rows={6} />
              </label>
              <label>
                <span>正确顺序（/ 分隔 id）</span>
                <input value={sortingAnswer} onChange={(event) => setSortingAnswer(event.target.value)} />
              </label>
            </div>
          </section>
        ) : null}

        {format === 'subjective' ? (
          <section className="editor-section">
            <h3>参考答案与采分点</h3>
            <label>
              <span>参考答案</span>
              <textarea value={referenceAnswer} onChange={(event) => setReferenceAnswer(event.target.value)} rows={5} />
            </label>
            <label>
              <span>建议字数上限</span>
              <input
                type="number"
                min="0"
                value={wordLimit}
                onChange={(event) => setWordLimit(event.target.value)}
                placeholder="如 250"
              />
            </label>
            <div className="section-head">
              <h3>采分点</h3>
              <button type="button" className="ghost small" onClick={() => setRubric((current) => [...current, { point: '', score: 5 }])}>
                添加采分点
              </button>
            </div>
            {rubric.map((item, index) => (
              <div className="option-edit-row" key={index}>
                <input
                  value={item.point}
                  onChange={(event) => updateRubric(index, { point: event.target.value })}
                  placeholder="采分点"
                />
                <input
                  type="number"
                  className="option-key"
                  value={item.score}
                  onChange={(event) => updateRubric(index, { score: Number(event.target.value) })}
                />
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => setRubric((current) => (current.length <= 1 ? current : current.filter((_, i) => i !== index)))}
                >
                  删除
                </button>
              </div>
            ))}
          </section>
        ) : null}

        <section className="editor-section">
          <div className="section-head">
            <h3>解析</h3>
            <span className="hint">可选；支持换行</span>
          </div>
          <textarea value={analysis} onChange={(event) => setAnalysis(event.target.value)} rows={4} placeholder="输入题目解析，支持 LaTeX 公式…" />
          {hasLatex(analysis) ? (
            <div className="formula-preview">
              <span>公式预览</span>
              <div><RichText text={analysis} /></div>
            </div>
          ) : null}
          <span className="field-caption">解析图片 · 可选</span>
          <ImageField bankId={bank.id} images={analysisImages} onChange={setAnalysisImages} emptyText="添加解析图片" />
        </section>

        <ErrorBar message={error} onClose={() => setError('')} />
      </form>
    </Modal>
  );
}
