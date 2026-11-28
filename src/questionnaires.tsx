import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { FormEvent, ReactNode } from "react";
import { calculateResult, errorMessage, getQuestionnaire, getTests } from "./api";
import type { Answer, Questionnaire, TestResult, TestSummary } from "./api";

type Load<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "error"; message: string };

function useResource<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; data: Load<T> } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setSnapshot({ key, data: { status: "ready", value } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setSnapshot({ key, data: { status: "error", message: errorMessage(error) } });
        }
      },
    );
    return () => controller.abort();
  }, [key, load, revision]);

  const data: Load<T> = snapshot?.key === key ? snapshot.data : { status: "loading" };
  function retry() {
    setSnapshot(null);
    setRevision((value) => value + 1);
  }
  return { data, retry };
}

function Page({ title, back = false, children }: { title: string; back?: boolean; children: ReactNode }) {
  return (
    <section className="inner">
      {back && <Link className="back" to="/tests">Все тесты</Link>}
      <h1>{title}</h1>
      {children}
    </section>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <>
      <p className="error" role="alert">{message}</p>
      <div className="actions"><button type="button" onClick={retry}>Повторить</button></div>
    </>
  );
}

export function Catalogue() {
  const { data, retry } = useResource(getTests, "catalogue");
  return (
    <Page title="Психологические тесты">
      <p className="lead">Выберите опросник. Результат доступен без входа.</p>
      {data.status === "loading" && <p className="status" role="status">Загрузка…</p>}
      {data.status === "error" && <LoadError message={data.message} retry={retry} />}
      {data.status === "ready" && <TestCards tests={data.value} />}
    </Page>
  );
}

function TestCards({ tests }: { tests: TestSummary[] }) {
  if (!tests.length) return <p className="status">Пока нет доступных тестов.</p>;
  return (
    <div className="cards">
      {tests.map((test) => (
        <article className="panel" key={test.id}>
          <h3>{test.name}</h3>
          <p>{test.description}</p>
          <div className="actions">
            <Link className="button primary" to={`/tests/${test.id}`} aria-label={`Открыть тест: ${test.name}`}>
              Открыть тест
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}

export function TestPage() {
  const { id } = useParams();
  if (!id || !/^[1-9]\d*$/.test(id)) {
    return <Page title="Опросник не найден" back><p className="status">Выберите тест из каталога.</p></Page>;
  }
  return <QuestionnaireLoader key={id} id={id} />;
}

function QuestionnaireLoader({ id }: { id: string }) {
  const load = useCallback((signal: AbortSignal) => getQuestionnaire(id, signal), [id]);
  const { data, retry } = useResource(load, id);
  if (data.status === "loading") {
    return <Page title="Опросник" back><p className="status" role="status">Загрузка…</p></Page>;
  }
  if (data.status === "error") {
    return <Page title="Опросник" back><LoadError message={data.message} retry={retry} /></Page>;
  }
  return <QuestionnaireView test={data.value} />;
}

function QuestionnaireView({ test }: { test: Questionnaire }) {
  const [step, setStep] = useState(-1);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [result, setResult] = useState<TestResult | null>(null);
  const [status, setStatus] = useState<"idle" | "submitting" | "error">("idle");
  const [message, setMessage] = useState("");
  const submission = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const item = test.questions[step];

  useEffect(() => () => submission.current?.abort(), []);
  useEffect(() => { heading.current?.focus(); }, [step, result]);

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || answers[item.id] === undefined || submission.current) return;
    if (step < test.questions.length - 1) {
      setStep(step + 1);
      return;
    }
    const payload: Answer[] = test.questions.map((question) => ({
      question_id: question.id,
      value: answers[question.id],
    }));
    const controller = new AbortController();
    submission.current = controller;
    setStatus("submitting");
    try {
      const response = await calculateResult(test.id, payload, controller.signal);
      if (!controller.signal.aborted) {
        setResult(response);
        setStatus("idle");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage(errorMessage(error));
        setStatus("error");
      }
    } finally {
      submission.current = null;
    }
  }

  if (result) {
    return <Page title={`Результат: ${test.name}`} back>
      <section className="panel step">
        <h2 ref={heading} tabIndex={-1}>Ваши баллы</h2>
        <ResultScales result={result} />
        <div className="actions">
          <button type="button" onClick={() => {
            setAnswers({});
            setStep(-1);
            setResult(null);
          }}>Пройти заново</button>
        </div>
      </section>
    </Page>;
  }

  if (!item) {
    return <Page title={test.name} back>
      <section className="panel step">
        <p className="instructions">{test.instructions}</p>
        <p>Вопросов: {test.questions.length}</p>
        <div className="actions">
          <button type="button" className="primary" disabled={!test.questions.length} onClick={() => setStep(0)}>
            Начать тест
          </button>
        </div>
      </section>
    </Page>;
  }

  const options = item.answer_scale ?? test.answer_scale;
  const busy = status === "submitting";
  return <Page title={test.name} back>
    <section className="panel step">
      <p className="subtle">Вопрос {step + 1} из {test.questions.length}</p>
      <progress aria-label="Прогресс теста" value={step + 1} max={test.questions.length} />
      <h2 ref={heading} tabIndex={-1}>{item.text}</h2>
      <form onSubmit={next}>
        <fieldset className="options" aria-label="Варианты ответа" disabled={busy}>
          {options.map((option) => (
            <label className="answer" key={option.value}>
              <input type="radio" name="answer" value={option.value} required
                checked={answers[item.id] === option.value}
                onChange={() => setAnswers({ ...answers, [item.id]: option.value })} />
              {option.label}
            </label>
          ))}
        </fieldset>
        <div className="actions">
          {step > 0 && <button type="button" disabled={busy} onClick={() => {
            setStatus("idle");
            setStep(step - 1);
          }}>Назад</button>}
          <button type="submit" className="primary" disabled={busy}>
            {step + 1 === test.questions.length ? "Показать результат" : "Далее"}
          </button>
        </div>
        {busy && <p className="status" role="status">Рассчитываем результат…</p>}
        {status === "error" && <p className="error" role="alert">{message}</p>}
      </form>
    </section>
  </Page>;
}

const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

function ResultScales({ result }: { result: TestResult }) {
  if ("domains" in result) {
    return <div className="result-scales">
      {result.domains.map((domain) => (
        <details key={domain.code}>
          <summary>{domain.name}: {numberFormat.format(domain.score)}</summary>
          <dl>
            {domain.facets.map((facet) => (
              <div className="score" key={facet.code}>
                <dt>{facet.name}</dt><dd>{numberFormat.format(facet.score)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>;
  }
  return <dl className="result-scales">
    <div className="score"><dt>Экстраверсия</dt><dd>{result.extraversion}</dd></div>
    <div className="score"><dt>Нейротизм</dt><dd>{result.neuroticism}</dd></div>
    <div className="score"><dt>Шкала искренности</dt><dd>{result.control}</dd></div>
  </dl>;
}
