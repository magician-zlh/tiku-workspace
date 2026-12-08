import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  practiceApi,
  type Checkin,
  type Material,
  type PracticeQuestion,
  type QuizSessionData,
} from '../api';
import { QuestionImages } from '../components/QuestionDetail';
import { QuestionForm } from '../components/QuestionForm';
import { RichText } from '../components/RichText';
import { Icon } from '../Icon';
import { ErrorBar } from '../components/ErrorBar';
import {
  FORMAT_LABEL,
  checkAnswer,
  correctAnswerText,
  displayAnswer,
  isAnswered,
  shuffle,
} from '../quiz';

type FinishedSummary = {
  correct: number;
  answered: number;
  total: number;
  accuracy: number;
  duration: number;
  unjudged: number;
  wrong: number;
  checkin: Checkin | null;
};

function formatTime(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const rest = value % 60;
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

const MATERIAL_SPLIT_KEY = 'tiku-material-split';

function readMaterialSplit() {
  try {
    const value = Number(window.localStorage.getItem(MATERIAL_SPLIT_KEY));
    if (Number.isFinite(value) && value >= 30 && value <= 70) return value;
  } catch {
    // localStorage may be unavailable in restricted contexts.
  }
  return 52;
}

function saveMaterialSplit(value: number) {
  try {
    window.localStorage.setItem(MATERIAL_SPLIT_KEY, String(Math.round(value)));
  } catch {
    // Width persistence is optional.
  }
}

export function Quiz({
  initialSession,
  onExit,
  onRefresh,
}: {
  initialSession: QuizSessionData;
  onExit: () => void;
  onRefresh: () => Promise<void>;
}) {
  const [session, setSession] = useState<QuizSessionData>(initialSession);
  const [questions, setQuestions] = useState<PracticeQuestion[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(initialSession.elapsedSeconds);
  const [busy, setBusy] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [materialExpanded, setMaterialExpanded] = useState(true);
  const [materialSplit, setMaterialSplit] = useState(readMaterialSplit);
  const [finished, setFinished] = useState<FinishedSummary | null>(null);
  const elapsedRef = useRef(elapsed);
  const sessionRef = useRef(session);
  const finishedRef = useRef(false);
  const autoFinishRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastOptionContextRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  sessionRef.current = session;
  elapsedRef.current = elapsed;

  useEffect(() => {
    void loadQuestions();
  }, []);

  useEffect(() => {
    if (loading || finished) return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [loading, finished]);

  useEffect(() => {
    if (!session.timeLimitSeconds || loading || finished || autoFinishRef.current) return;
    if (elapsed >= session.timeLimitSeconds) {
      autoFinishRef.current = true;
      void finishQuiz(true);
    }
  }, [elapsed, session.timeLimitSeconds, loading, finished]);

  useEffect(() => {
    if (loading || finished) return;
    const timer = window.setTimeout(() => {
      void practiceApi
        .saveSession({ ...session, elapsedSeconds: elapsedRef.current })
        .catch(() => undefined);
    }, 400);
    saveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimerRef.current === timer) saveTimerRef.current = null;
    };
  }, [session, loading, finished]);

  useEffect(
    () => () => {
      if (!finishedRef.current && sessionRef.current.ids.length) {
        void practiceApi
          .saveSession({ ...sessionRef.current, elapsedSeconds: elapsedRef.current })
          .catch(() => undefined);
      }
    },
    [],
  );

  async function loadQuestions(silent = false): Promise<PracticeQuestion[] | null> {
    if (!silent) setLoading(true);
    setError('');
    try {
      const result = await practiceApi.questions({
        ids: initialSession.ids,
        limit: 500,
        order: 'sequence',
      });
      const map = new Map(result.questions.map((question) => [question.id, question]));
      const ordered = initialSession.ids
        .map((id) => map.get(id))
        .filter((question): question is PracticeQuestion => Boolean(question));
      if (!ordered.length) throw new Error('这次练习的题目已不存在，请重新开始');
      setQuestions(ordered);
      setMaterials(result.materials);
      if (ordered.length < initialSession.ids.length) {
        setError(`有 ${initialSession.ids.length - ordered.length} 道题已被移除，已自动跳过。`);
      }
      return ordered;
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '读取题目失败');
      return null;
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const current = questions[session.index] || questions[0];
  const material = current?.materialId
    ? materials.find((item) => item.externalId === current.materialId && item.bankId === current.bankId)
    : null;
  const materialGroup = useMemo(
    () => (current?.materialId
      ? questions
          .map((question, index) => ({ question, index }))
          .filter((item) => item.question.materialId === current.materialId)
      : []),
    [questions, current?.materialId],
  );
  const materialSet = Boolean(material && materialGroup.length > 1);

  function startMaterialResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!materialSet) return;
    const card = event.currentTarget.closest('.quiz-card') as HTMLElement | null;
    if (!card) return;
    event.preventDefault();
    const rect = card.getBoundingClientRect();
    const styles = window.getComputedStyle(card);
    const paddingLeft = Number.parseFloat(styles.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(styles.paddingRight) || 0;
    const left = rect.left + paddingLeft;
    const width = Math.max(1, rect.width - paddingLeft - paddingRight);
    const apply = (clientX: number) => {
      const percent = Math.min(70, Math.max(30, ((clientX - left) / width) * 100));
      setMaterialSplit(percent);
    };
    apply(event.clientX);
    const move = (moveEvent: PointerEvent) => apply(moveEvent.clientX);
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      setMaterialSplit((current) => {
        saveMaterialSplit(current);
        return current;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
  }

  function nudgeMaterialResize(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setMaterialSplit((current) => {
      const next = Math.min(70, Math.max(30, current + (event.key === 'ArrowLeft' ? -2 : 2)));
      saveMaterialSplit(next);
      return next;
    });
  }

  useEffect(() => {
    setMaterialExpanded(true);
  }, [current?.materialId]);

  const currentAnswer = current ? session.answers[current.id] : undefined;
  const excludedOptions = current ? session.excluded?.[current.id] || [] : [];
  const imageOptions = Boolean(current?.options.some((option) => option.images?.length));
  const submitted = current ? Boolean(session.submitted[current.id]) : false;
  const result = current ? session.results[current.id] : undefined;
  const locked = session.mode === 'practice' && submitted;
  const answeredCount = questions.filter((question) => isAnswered(question, effectiveAnswer(question))).length;

  async function refreshAfterEdit(previous: PracticeQuestion) {
    setEditOpen(false);
    const updated = await loadQuestions(true);
    const nextQuestion = updated?.find((question) => question.id === previous.id);
    if (!nextQuestion) {
      await onRefresh();
      return;
    }
    setSession((prev) => {
      const id = nextQuestion.id;
      if (previous.format !== nextQuestion.format) {
        const answers = { ...prev.answers };
        const submittedState = { ...prev.submitted };
        const results = { ...prev.results };
        delete answers[id];
        delete submittedState[id];
        delete results[id];
        return { ...prev, answers, submitted: submittedState, results };
      }
      if (!prev.submitted[id]) return prev;
      return {
        ...prev,
        results: {
          ...prev.results,
          [id]: checkAnswer(nextQuestion, prev.answers[id]),
        },
      };
    });
    await onRefresh();
  }

  useEffect(() => {
    if (!current || current.format !== 'sorting' || submitted) return;
    if (session.answers[current.id] === undefined) {
      setAnswer(current.id, shuffle(current.items.map((item) => item.id)));
    }
  }, [current?.id]);

  useEffect(() => {
    setNoteDraft(current?.state.note || '');
    setNoteOpen(false);
  }, [current?.id]);

  function effectiveAnswer(question: PracticeQuestion): unknown {
    const value = session.answers[question.id];
    if (question.format === 'sorting' && !Array.isArray(value)) {
      return question.items.map((item) => item.id);
    }
    return value;
  }

  function setAnswer(questionId: string, value: unknown) {
    setSession((previous) => ({
      ...previous,
      answers: { ...previous.answers, [questionId]: value },
    }));
  }

  function toggleExcluded(optionKey: string) {
    if (!current || locked) return;
    setSession((previous) => {
      const existing = previous.excluded?.[current.id] || [];
      const nextExcluded = existing.includes(optionKey)
        ? existing.filter((key) => key !== optionKey)
        : [...existing, optionKey];
      const answers = { ...previous.answers };
      if (nextExcluded.includes(optionKey)) {
        const currentValue = answers[current.id];
        if (current.format === 'multiple' && Array.isArray(currentValue)) {
          answers[current.id] = currentValue.filter((key) => key !== optionKey);
        } else if (currentValue === optionKey) {
          delete answers[current.id];
        }
      }
      return {
        ...previous,
        answers,
        excluded: { ...previous.excluded, [current.id]: nextExcluded },
      };
    });
  }

  function handleOptionContextMenu(event: ReactMouseEvent<HTMLElement>, optionKey: string) {
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    const last = lastOptionContextRef.current;
    if (last.key === optionKey && now - last.at < 300) return;
    lastOptionContextRef.current = { key: optionKey, at: now };
    toggleExcluded(optionKey);
  }

  function go(index: number) {
    if (index < 0 || index >= questions.length) return;
    setSession((previous) => ({ ...previous, index, elapsedSeconds: elapsedRef.current }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function chooseSingle(key: string) {
    if (!current || locked) return;
    setAnswer(current.id, key);
  }

  function toggleMultiple(key: string) {
    if (!current || locked) return;
    setSession((previous) => {
      const existing = previous.answers[current.id];
      const list = Array.isArray(existing) ? [...existing] : [];
      const next = list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
      return {
        ...previous,
        answers: { ...previous.answers, [current.id]: next },
      };
    });
  }

  function updateFill(index: number, value: string) {
    if (!current || locked) return;
    const list = Array.isArray(currentAnswer) ? [...currentAnswer] : [];
    list[index] = value;
    setAnswer(current.id, list);
  }

  function updateMatching(leftId: string, rightId: string) {
    if (!current || locked) return;
    const value = currentAnswer && typeof currentAnswer === 'object' && !Array.isArray(currentAnswer)
      ? { ...(currentAnswer as Record<string, string>) }
      : {};
    if (rightId) value[leftId] = rightId;
    else delete value[leftId];
    setAnswer(current.id, value);
  }

  function moveSorting(index: number, direction: number) {
    if (!current || locked) return;
    const order = Array.isArray(currentAnswer)
      ? [...currentAnswer]
      : current.items.map((item) => item.id);
    const target = index + direction;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    setAnswer(current.id, order);
  }

  async function saveNote() {
    if (!current) return;
    setNoteBusy(true);
    setError('');
    try {
      const result = await practiceApi.updateState(current.id, { note: noteDraft });
      setQuestions((list) =>
        list.map((question) =>
          question.id === current.id ? { ...question, state: result.state } : question,
        ),
      );
      setNoteOpen(false);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存笔记失败');
    } finally {
      setNoteBusy(false);
    }
  }

  async function toggleFavorite() {
    if (!current) return;
    try {
      const next = await practiceApi.toggleFavorite(current.id, !current.state.favorite);
      setQuestions((list) =>
        list.map((question) =>
          question.id === current.id
            ? { ...question, state: { ...question.state, favorite: next.favorite } }
            : question,
        ),
      );
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '收藏失败');
    }
  }

  async function submitCurrent() {
    if (!current || busy) return;
    const answer = effectiveAnswer(current);
    if (!isAnswered(current, answer)) {
      setError('请先完成本题再提交');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (current.format === 'subjective') {
        setSession((previous) => ({
          ...previous,
          submitted: { ...previous.submitted, [current.id]: true },
          results: { ...previous.results, [current.id]: null },
          elapsedSeconds: elapsedRef.current,
        }));
      } else {
        const correct = checkAnswer(current, answer) === true;
        setSession((previous) => ({
          ...previous,
          submitted: { ...previous.submitted, [current.id]: true },
          results: { ...previous.results, [current.id]: correct },
          elapsedSeconds: elapsedRef.current,
        }));
        const saved = await practiceApi.answer(current.id, correct, answer);
        setQuestions((list) =>
          list.map((question) =>
            question.id === current.id ? { ...question, state: saved.state } : question,
          ),
        );
      }
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存作答失败');
    } finally {
      setBusy(false);
    }
  }

  async function selfGrade(correct: boolean) {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    try {
      setSession((previous) => ({
        ...previous,
        submitted: { ...previous.submitted, [current.id]: true },
        results: { ...previous.results, [current.id]: correct },
        elapsedSeconds: elapsedRef.current,
      }));
      const saved = await practiceApi.answer(current.id, correct, effectiveAnswer(current));
      setQuestions((list) =>
        list.map((question) =>
          question.id === current.id ? { ...question, state: saved.state } : question,
        ),
      );
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : '保存自评失败');
    } finally {
      setBusy(false);
    }
  }

  async function finishQuiz(force = false) {
    if (busy || !questions.length) return;
    const unanswered = questions.filter((question) => !isAnswered(question, effectiveAnswer(question))).length;
    if (!force && session.mode === 'exam' && unanswered > 0 && !window.confirm(`还有 ${unanswered} 题未作答，确定交卷吗？`)) {
      return;
    }
    if (!force && session.mode === 'practice' && !Object.values(session.submitted).some(Boolean)) {
      if (!window.confirm('还没有提交任何题目，确定结束本次练习吗？')) return;
    }
    setBusy(true);
    setError('');
    finishedRef.current = true;
    if (saveTimerRef.current != null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      let correct = 0;
      let answered = 0;
      let unjudged = 0;
      const wrongIds: string[] = [];
      const record: { question: PracticeQuestion; answer: unknown; correct: boolean }[] = [];

      if (session.mode === 'exam') {
        for (const question of questions) {
          const answer = effectiveAnswer(question);
          if (!isAnswered(question, answer)) continue;
          answered += 1;
          if (question.format === 'subjective') {
            unjudged += 1;
            continue;
          }
          const isCorrect = checkAnswer(question, answer) === true;
          if (isCorrect) correct += 1;
          else wrongIds.push(question.id);
          record.push({ question, answer, correct: isCorrect });
        }
        for (const item of record) {
          await practiceApi.answer(item.question.id, item.correct, item.answer);
        }
      } else {
        for (const question of questions) {
          if (!session.submitted[question.id]) continue;
          answered += 1;
          const value = session.results[question.id];
          if (value === true) correct += 1;
          else if (value === false) wrongIds.push(question.id);
          else unjudged += 1;
        }
      }

      const durationSeconds = elapsedRef.current;
      const response = await practiceApi.finish({
        bankId: session.bankId,
        bankName: session.bankName,
        mode: session.mode,
        scope: session.scope,
        startedAt: session.startedAt,
        total: answered,
        correct,
        answered,
        durationSeconds,
        wrongIds,
      });
      await practiceApi.clearSession().catch(() => undefined);
      setFinished({
        correct,
        answered,
        total: questions.length,
        accuracy: answered ? Math.round((correct / answered) * 100) : 0,
        duration: durationSeconds,
        unjudged,
        wrong: wrongIds.length,
        checkin: response.checkin,
      });
      await onRefresh();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (nextError) {
      finishedRef.current = false;
      setError(nextError instanceof Error ? nextError.message : '结束练习失败');
    } finally {
      setBusy(false);
    }
  }

  async function exit() {
    if (!finishedRef.current) {
      await practiceApi
        .saveSession({ ...session, elapsedSeconds: elapsedRef.current })
        .catch(() => undefined);
    }
    onExit();
  }

  if (loading) return <div className="empty-panel">正在准备题目…</div>;
  if (!current) {
    return (
      <div className="empty-panel">
        <h2>无法开始答题</h2>
        <p>{error || '题目为空，请返回题库重新选择。'}</p>
        <button className="primary" onClick={onExit}>
          返回题库
        </button>
      </div>
    );
  }

  if (finished) {
    return (
      <section className="page quiz-result">
        <div className="result-card">
          <div className={`result-icon ${finished.accuracy >= 60 ? 'good' : 'warn'}`}>
            <Icon name={finished.accuracy >= 60 ? 'checkCircle' : 'target'} />
          </div>
          <div className="eyebrow">{session.mode === 'exam' ? '本次模拟考试已完成' : '本次练习已完成'}</div>
          <h1>{session.bankName || '练习'}</h1>
          <p className="result-sub">
            {session.mode === 'exam' ? '模拟考试' : '练习模式'} · {session.scope === 'wrong' ? '错题重练' : session.scope === 'favorites' ? '收藏练习' : session.scope === 'plan' ? '今日计划' : session.scope === 'custom' ? '跨题库综合卷' : '题库练习'}
          </p>
          <div className="result-score">
            <strong>{finished.accuracy}%</strong>
            <span>正确率</span>
          </div>
          <div className="result-stats">
            <div>
              <span>作答</span>
              <strong>{finished.answered}</strong>
            </div>
            <div>
              <span>答对</span>
              <strong>{finished.correct}</strong>
            </div>
            <div>
              <span>错题</span>
              <strong>{finished.wrong}</strong>
            </div>
            <div>
              <span>用时</span>
              <strong>{formatTime(finished.duration)}</strong>
            </div>
          </div>
          {finished.unjudged ? (
            <p className="hint">有 {finished.unjudged} 道主观题未计入自动得分，可在错题本或题目详情中查看参考答案。</p>
          ) : null}
          {finished.checkin ? (
            <div className="result-checkin">
              <Icon name="checkCircle" className="sm" />
              今日已自动打卡 · 正确率 {finished.checkin.accuracy}% · {finished.checkin.minutes} 分钟
            </div>
          ) : null}
          <div className="result-actions">
            <button className="primary" onClick={onExit}>
              返回题库
            </button>
          </div>
        </div>
      </section>
    );
  }

  const progress = Math.round(((session.index + 1) / questions.length) * 100);
  const showResult = session.mode === 'practice' && submitted;

  return (
    <section className="quiz-page">
      <div className="quiz-head">
        <button className="ghost small" onClick={() => void exit()}>
          <Icon name="chevronLeft" className="sm" />
          退出并保存
        </button>
        <div className="quiz-title">
          <h1>{session.bankName || '综合练习'}</h1>
          <p>
            {session.mode === 'exam' ? '模拟考试' : '练习模式'} · {session.scope === 'wrong' ? '错题重练' : session.scope === 'favorites' ? '收藏练习' : session.scope === 'plan' ? '今日计划' : session.scope === 'custom' ? '跨题库综合卷' : '题库练习'} · 第 {session.index + 1} / {questions.length} 题
          </p>
        </div>
        <div className="quiz-head-actions">
          <span className={`quiz-timer ${session.timeLimitSeconds && session.timeLimitSeconds - elapsed <= 300 ? 'warning' : ''}`}>
            <Icon name="timer" className="sm" />
            {session.timeLimitSeconds ? `剩余 ${formatTime(Math.max(0, session.timeLimitSeconds - elapsed))}` : formatTime(elapsed)}
          </span>
          <button className="accent-button" onClick={() => void finishQuiz()} disabled={busy}>
            {session.mode === 'exam' ? '交卷' : '结束练习'}
          </button>
        </div>
      </div>
      <div className="quiz-progress">
        <i style={{ width: `${progress}%` }} />
      </div>

      <ErrorBar message={error} onClose={() => setError('')} />

      <div className="quiz-layout">
        <main
          className={`quiz-card ${materialSet ? 'material-set' : ''}`.trim()}
          style={materialSet ? ({ '--material-split': `${materialSplit}%` } as CSSProperties) : undefined}
        >
          <div className="quiz-meta">
            <span className={`format-badge format-${current.format}`}>{FORMAT_LABEL[current.format] || current.format}</span>
            <span className="id-chip">{current.externalId}</span>
            <span className="question-type">{current.type}</span>
            <span className="question-chapter">{current.chapter}</span>
            {current.state.attemptCount ? <span className="done-badge">已做</span> : null}
            {current.state.wrongCount ? <span className="badge red">错 {current.state.wrongCount} 次</span> : null}
            <button
              type="button"
              className={`favorite-button ${current.state.favorite ? 'active' : ''}`}
              onClick={() => void toggleFavorite()}
              title={current.state.favorite ? '取消收藏' : '收藏本题'}
            >
              <Icon name="star" className="sm" />
              {current.state.favorite ? '已收藏' : '收藏'}
            </button>
            <button
              type="button"
              className={`favorite-button ${current.state.note ? 'active' : ''}`}
              onClick={() => setNoteOpen((value) => !value)}
              title="写笔记"
            >
              <Icon name="note" className="sm" />
              {current.state.note ? '有笔记' : '笔记'}
            </button>
            <button
              type="button"
              className="favorite-button"
              onClick={() => setEditOpen(true)}
              title="编辑题目、选项和解析"
            >
              <Icon name="edit" className="sm" />
              编辑
            </button>
          </div>

          {noteOpen ? (
            <div className="note-panel">
              <textarea
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                rows={3}
                placeholder="记录这道题的思路、易错点或记忆方法…"
              />
              <div>
                <button type="button" className="ghost small" onClick={() => setNoteOpen(false)}>
                  取消
                </button>
                <button type="button" className="primary note-save" onClick={() => void saveNote()} disabled={noteBusy}>
                  {noteBusy ? '保存中…' : '保存笔记'}
                </button>
              </div>
            </div>
          ) : null}

          {material ? (
            <div className={`material-box ${materialExpanded ? 'expanded' : ''}`}>
              <div className="material-head">
                <Icon name="layers" className="sm" />
                <strong title={material.title || '未命名材料'}>材料 · {material.title || '未命名材料'}</strong>
                <span className="material-count">共 {materialGroup.length} 题</span>
                <button
                  type="button"
                  className="ghost small material-toggle"
                  onClick={() => setMaterialExpanded((value) => !value)}
                >
                  {materialExpanded ? '收起材料' : '展开全文'}
                </button>
              </div>
              <div className="material-body">
                <p><RichText text={material.text} /></p>
                <QuestionImages images={material.images} />
              </div>
            </div>
          ) : null}

          {materialSet ? (
            <div
              className="material-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整材料与题目宽度"
              tabIndex={0}
              onPointerDown={startMaterialResize}
              onKeyDown={nudgeMaterialResize}
            />
          ) : null}

          <div className="quiz-question-main">
          {material && materialGroup.length > 1 ? (
            <div className="subq-nav" aria-label="材料小题">
              <span className="subq-title">题号</span>
              {materialGroup.map((item, index) => {
                const isCurrent = item.index === session.index;
                const isSubmitted = Boolean(session.submitted[item.question.id]);
                const itemResult = session.results[item.question.id];
                const stateClass = isCurrent
                  ? 'active'
                  : isSubmitted
                    ? itemResult === false ? 'wrong' : 'done'
                    : '';
                return (
                  <button
                    key={item.question.id}
                    type="button"
                    className={`subq-btn ${stateClass}`.trim()}
                    onClick={() => go(item.index)}
                    title={`第 ${index + 1} 题 · ${item.question.externalId}`}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="quiz-stem"><RichText text={current.stem} /></div>
          <QuestionImages images={current.images} />

          <div className="answer-area">
            {current.format === 'single' || current.format === 'multiple' ? (
              <div className={`choice-list ${imageOptions ? 'image-choice-list' : ''}`}>
                {current.options.map((option) => {
                  const selected = current.format === 'multiple'
                    ? Array.isArray(currentAnswer) && currentAnswer.includes(option.key)
                    : currentAnswer === option.key;
                  const correctOption = session.mode === 'practice' && submitted
                    ? (Array.isArray(current.answer) ? current.answer.includes(option.key) : current.answer === option.key)
                    : false;
                  const excluded = excludedOptions.includes(option.key);
                  return (
                    <div
                      role="button"
                      tabIndex={locked ? -1 : 0}
                      aria-disabled={locked || excluded}
                      aria-pressed={selected}
                      className={`choice-row ${imageOptions ? 'image-choice-row' : ''} ${selected ? 'selected' : ''} ${excluded ? 'excluded' : ''} ${locked ? 'locked' : ''} ${showResult && correctOption ? 'correct' : ''} ${showResult && selected && !correctOption ? 'wrong' : ''}`.trim()}
                      key={option.key}
                      onClick={() => {
                        if (excluded || locked) return;
                        if (current.format === 'multiple') toggleMultiple(option.key);
                        else chooseSingle(option.key);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        if (excluded || locked) return;
                        if (current.format === 'multiple') toggleMultiple(option.key);
                        else chooseSingle(option.key);
                      }}
                      onContextMenu={(event) => handleOptionContextMenu(event, option.key)}
                    >
                      <span className="choice-key">{option.key}</span>
                      <span className="choice-body">
                        {option.text ? <RichText text={option.text} /> : null}
                        <QuestionImages images={option.images} link={false} compact />
                      </span>
                      <button
                        type="button"
                        className={`choice-exclude ${excluded ? 'active' : ''}`.trim()}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleExcluded(option.key);
                        }}
                        onContextMenu={(event) => handleOptionContextMenu(event, option.key)}
                        disabled={locked}
                        title={excluded ? '恢复此选项' : '排除此选项（也可右键点击选项）'}
                        aria-label={excluded ? `恢复选项 ${option.key}` : `排除选项 ${option.key}`}
                      >
                        <Icon name={excluded ? 'refresh' : 'close'} className="sm" />
                        <span>{excluded ? '恢复' : '排除'}</span>
                      </button>
                      {showResult && correctOption ? <Icon name="checkCircle" className="choice-mark ok" /> : null}
                      {showResult && selected && !correctOption ? <Icon name="xCircle" className="choice-mark bad" /> : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            {current.format === 'truefalse' ? (
              <div className="choice-list truefalse-list">
                {[true, false].map((value) => {
                  const selected = currentAnswer === value;
                  const correctOption = showResult && Boolean(current.answer) === value;
                  return (
                    <button
                      type="button"
                      className={`choice-row ${selected ? 'selected' : ''} ${correctOption ? 'correct' : ''} ${showResult && selected && !correctOption ? 'wrong' : ''}`}
                      key={String(value)}
                      onClick={() => setAnswer(current.id, value)}
                      disabled={locked}
                    >
                      <span className="choice-key">{value ? '✓' : '×'}</span>
                      <span className="choice-body">{value ? '正确' : '错误'}</span>
                      {correctOption ? <Icon name="checkCircle" className="choice-mark ok" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {current.format === 'fill' ? (
              <div className="fill-answer-list">
                {current.blanks.map((blank, index) => (
                  <label key={blank.id}>
                    <span>{blank.label || `第 ${blank.id} 空`}</span>
                    <input
                      value={Array.isArray(currentAnswer) ? String(currentAnswer[index] || '') : ''}
                      onChange={(event) => updateFill(index, event.target.value)}
                      placeholder={blank.placeholder || '填写答案'}
                      disabled={locked}
                    />
                  </label>
                ))}
              </div>
            ) : null}

            {current.format === 'matching' ? (
              <div className="matching-list">
                {current.left.map((left) => (
                  <label key={left.id}>
                    <span>
                      <b>{left.id}</b>
                      {left.text}
                    </span>
                    <select
                      value={
                        currentAnswer && typeof currentAnswer === 'object' && !Array.isArray(currentAnswer)
                          ? String((currentAnswer as Record<string, string>)[left.id] || '')
                          : ''
                      }
                      onChange={(event) => updateMatching(left.id, event.target.value)}
                      disabled={locked}
                    >
                      <option value="">选择匹配项</option>
                      {current.right.map((right) => (
                        <option key={right.id} value={right.id}>
                          {right.id}. {right.text}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            ) : null}

            {current.format === 'sorting' ? (
              <div className="sorting-list">
                {(Array.isArray(currentAnswer) ? currentAnswer : current.items.map((item) => item.id)).map((id, index) => {
                  const item = current.items.find((candidate) => candidate.id === id);
                  if (!item) return null;
                  return (
                    <div className="sorting-row" key={id}>
                      <span className="sorting-index">{index + 1}</span>
                      <span>{item.text}</span>
                      <div>
                        <button type="button" className="icon-button" onClick={() => moveSorting(index, -1)} disabled={locked || index === 0} aria-label="上移">
                          <Icon name="arrowUp" className="sm" />
                        </button>
                        <button type="button" className="icon-button" onClick={() => moveSorting(index, 1)} disabled={locked || index === current.items.length - 1} aria-label="下移">
                          <Icon name="arrowDown" className="sm" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {current.format === 'subjective' ? (
              <div className="subjective-answer">
                <textarea
                  value={typeof currentAnswer === 'string' ? currentAnswer : ''}
                  onChange={(event) => setAnswer(current.id, event.target.value)}
                  rows={6}
                  placeholder="在这里作答；提交后可对照参考答案自评"
                  disabled={locked}
                />
                <span className="hint">
                  {String(currentAnswer || '').length} 字{current.wordLimit ? ` · 建议不超过 ${current.wordLimit} 字` : ''}
                </span>
              </div>
            ) : null}
          </div>

          {showResult ? (
            <div className={`quiz-feedback ${result === true ? 'ok' : result === false ? 'bad' : 'plain'}`}>
              <div className="feedback-title">
                <Icon name={result === true ? 'checkCircle' : result === false ? 'xCircle' : 'note'} />
                {result === true ? '回答正确' : result === false ? '回答错误' : '已提交，请对照参考答案自评'}
              </div>
              <div className="feedback-line answer-correct">
                <span>正确答案</span>
                <b>{correctAnswerText(current)}</b>
              </div>
              <div className={`feedback-line ${result === true ? 'answer-correct' : result === false ? 'answer-wrong' : ''}`.trim()}>
                <span>你的答案</span>
                <b>{displayAnswer(current, currentAnswer)}</b>
              </div>
              {current.format === 'subjective' && current.referenceAnswer ? (
                <div className="reference-box">
                  <h4>参考答案</h4>
                  <p><RichText text={current.referenceAnswer} /></p>
                  {current.rubric.length ? (
                    <ul>
                      {current.rubric.map((item, index) => (
                        <li key={index}>
                          <RichText text={item.point} />（{item.score} 分）
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              {current.format === 'subjective' && result === null ? (
                <div className="self-grade">
                  <span>自评：</span>
                  <button type="button" className="ghost small" onClick={() => void selfGrade(true)} disabled={busy}>
                    答对了
                  </button>
                  <button type="button" className="ghost small danger" onClick={() => void selfGrade(false)} disabled={busy}>
                    答错了
                  </button>
                </div>
              ) : null}
              {current.analysis ? (
                <div className="feedback-analysis">
                  <h4>解析</h4>
                  <p><RichText text={current.analysis} /></p>
                </div>
              ) : null}
              <QuestionImages images={current.analysisImages} />
              {current.state.note ? (
                <div className="feedback-note">
                  <h4>我的笔记</h4>
                  <p><RichText text={current.state.note} /></p>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="quiz-footer">
            <button className="ghost" onClick={() => go(session.index - 1)} disabled={session.index === 0}>
              <Icon name="chevronLeft" className="sm" />
              上一题
            </button>
            <span className="hint">已答 {answeredCount} / {questions.length}</span>
            <div className="quiz-footer-actions">
              {session.mode === 'practice' && !submitted ? (
                <button
                  className="primary submit-inline"
                  onClick={() => void submitCurrent()}
                  disabled={busy || !isAnswered(current, effectiveAnswer(current))}
                >
                  {busy ? '正在保存…' : '提交答案'}
                </button>
              ) : session.index === questions.length - 1 ? (
                <button className="primary" onClick={() => void finishQuiz()} disabled={busy}>
                  完成练习
                </button>
              ) : (
                <button className="primary" onClick={() => go(session.index + 1)}>
                  下一题
                  <Icon name="chevronRight" className="sm" />
                </button>
              )}
            </div>
          </div>
          </div>
        </main>

        <aside className="quiz-side">
          <div className="answer-sheet">
            <div className="sheet-head">
              <h3>答题卡</h3>
              <span>{answeredCount} / {questions.length}</span>
            </div>
            <div className="answer-grid">
              {questions.map((question, index) => {
                let className = 'answer-cell';
                if (index === session.index) className += ' current';
                if (session.mode === 'practice' && session.submitted[question.id]) {
                  const value = session.results[question.id];
                  className += value === true ? ' ok' : value === false ? ' bad' : ' filled';
                } else if (isAnswered(question, effectiveAnswer(question))) {
                  className += ' filled';
                }
                return (
                  <button key={question.id} className={className} onClick={() => go(index)} title={`第 ${index + 1} 题`}>
                    {index + 1}
                  </button>
                );
              })}
            </div>
            <div className="sheet-legend">
              <span><i className="ok" />正确</span>
              <span><i className="bad" />错误</span>
              <span><i className="filled" />已答</span>
              <span><i className="current" />当前</span>
            </div>
          </div>
          <div className="quiz-side-info">
            <Icon name="target" />
            <p>答题进度会自动保存，退出后可在大厅继续上次答题。</p>
            <button className="ghost small" onClick={() => void exit()}>
              退出并保存
            </button>
          </div>
        </aside>
      </div>

      {editOpen && current ? (
        <QuestionForm
          bank={{ id: current.bankId, name: current.bankName }}
          question={current}
          material={material}
          onClose={() => setEditOpen(false)}
          onSaved={() => void refreshAfterEdit(current)}
        />
      ) : null}
    </section>
  );
}
