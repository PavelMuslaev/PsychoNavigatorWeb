export interface TestSummary {
  id: number;
  name: string;
  description: string;
}

interface AnswerOption {
  value: number;
  label: string;
}

interface Question {
  id: number;
  text: string;
  answer_scale?: AnswerOption[] | null;
}

export interface Questionnaire extends TestSummary {
  instructions: string;
  answer_scale: AnswerOption[];
  questions: Question[];
}

export interface Answer {
  question_id: number;
  value: number;
}

interface Scale {
  code: string;
  name: string;
  score: number;
}

export type TestResult =
  | { test_id: number; domains: (Scale & { facets: Scale[] })[] }
  | { test_id: 2; extraversion: number; neuroticism: number; control: number };

const baseUrl = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");

class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API returned ${status}`);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(baseUrl + path, {
    ...options,
    headers: { Accept: "application/json", ...options.headers },
  });
  if (!response.ok) throw new ApiError(response.status);
  return response.json() as Promise<T>;
}

export function getTests(signal: AbortSignal) {
  return request<TestSummary[]>("/tests", { signal });
}

export function getQuestionnaire(id: string, signal: AbortSignal) {
  return request<Questionnaire>(`/tests/${id}`, { signal });
}

export function calculateResult(id: number, answers: Answer[], signal: AbortSignal) {
  return request<TestResult>(`/tests/${id}/results`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
    signal,
  });
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 404: return "Опросник не найден.";
      case 422: return "Сервис отклонил ответы. Проверьте их и отправьте ещё раз.";
      case 501: return "Расчёт результата для этого опросника пока недоступен.";
    }
  }
  return "Сервис временно недоступен. Попробуйте ещё раз.";
}
