const main = document.querySelector("#content");
const site = document.querySelector("#site");
const themeButton = document.querySelector("#theme");
const dialog = document.querySelector("#confirm");
const pageSize = 10;
const psychologistName = "Муслаев Владимир Владимирович";
const materialPages = { article: "Статьи", video: "Видеоподкасты", book: "Книги" };
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });
const numberFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

let visit = 0;
let session = null;
let draft = null;
let result = null;
let pendingDelete = null;
let busy = false;

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

const link = (path, label, primary = false) =>
  `<a class="button${primary ? " primary" : ""}" href="${path}">${label}</a>`;
const button = (action, label, primary = false) =>
  `<button type="button" data-action="${action}"${primary ? ' class="primary"' : ""}>${label}</button>`;
const actions = (...items) => `<div class="actions">${items.join("")}</div>`;
const page = (heading, content, back = "") =>
  `<section class="inner">${back}<h1>${escape(heading)}</h1>${content}</section>`;
const backLink = (target, label) => `<a class="back" href="${target}">${label}</a>`;
const notice = '<p class="status" role="status" data-notice></p>';

function display(html, focus = true) {
  main.innerHTML = html;
  if (focus) main.focus({ preventScroll: true });
}

function currentRoute() {
  return location.hash.slice(1).split("/");
}

class RequestError extends Error {
  constructor(status) {
    super(String(status));
    this.status = status;
  }
}

async function request(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (method !== "GET") headers["X-PsychoNavigator"] = "web";
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method, headers, credentials: "same-origin", body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new RequestError(response.status);
  return response.status === 204 ? null : response.json();
}

async function getSession() {
  session ??= await request("/api/session");
  return session;
}

function portrait() {
  return `<figure><span class="portrait-photo">${session?.portrait_available
    ? '<img src="/portrait.jpg" alt="Портрет Владимира Муслаева" width="1086" height="1448">'
    : '<span aria-hidden="true">ВМ</span>'}</span><figcaption class="portrait-name"><strong>${psychologistName}</strong>Психолог</figcaption></figure>`;
}

function home() {
  return `<section class="home-portrait"><div class="hero-copy">
    <h1>Психология для повседневной жизни</h1>
    <p class="lead">Помогаю лучше понять себя и свои отношения с другими.</p>
    ${actions(link("#tests", "Пройти тест", true), link("#booking", "Консультации"))}
    </div>${portrait()}</section>
    <section class="home-band"><div class="band-title"><h2>Психологические тесты</h2>
    <span>Без регистрации</span></div>${actions(link("#tests", "Каталог тестов"), link("#history", "Моя история"))}</section>
    <section class="quick-links"><h2>Материалы</h2>${Object.entries(materialPages).map(([key, title]) =>
      `<a href="#materials/${key}">${title}</a>`).join("")}</section>`;
}

function inDevelopment(title, identity = "") {
  return page(title, `${identity}<p class="lead">Находится в разработке.</p>`, backLink("#home", "На главную"));
}

function catalogue(tests) {
  return page("Психологические тесты", '<p class="lead">Выберите опросник. Результат доступен без входа.</p>'
    + (tests.length ? `<div class="cards">${tests.map(test => `<article class="panel"><h3>${escape(test.name)}</h3>
      <p>${escape(test.description)}</p>${actions(link("#test/" + Number(test.id), "Открыть тест", true))}</article>`).join("")}</div>`
      : '<p class="status">Пока нет доступных тестов.</p>'));
}

function intro(test) {
  const signIn = session?.history_enabled && !session.signed_in
    ? '<p>Если хотите сохранить результат в общей истории, <a href="/auth/login">войдите через Telegram</a> перед прохождением.</p>' : "";
  return page(test.name, `<div class="panel step"><p class="instructions">${escape(test.instructions)}</p>
    <p>Вопросов: ${test.questions.length}</p>${signIn}${actions(button("start", "Начать тест", true))}</div>`,
    backLink("#tests", "Все тесты"));
}

function question() {
  const { test, index, answers } = draft;
  const item = test.questions[index];
  const options = item.answer_scale ?? test.answer_scale;
  return page(test.name, `<section class="panel step">
    <p class="subtle">Вопрос ${index + 1} из ${test.questions.length}</p>
    <progress aria-label="Прогресс теста" value="${index + 1}" max="${test.questions.length}"></progress>
    <h2>${escape(item.text)}</h2>
    <form data-answers><fieldset class="options" aria-label="Варианты ответа">${options.map(option =>
      `<label class="answer"><input type="radio" name="value" value="${Number(option.value)}"
        ${answers.get(item.id) === option.value ? "checked" : ""} required> ${escape(option.label)}</label>`).join("")}</fieldset>
    ${actions(index ? button("previous", "Назад") : "", `<button class="primary" type="submit">${index + 1 === test.questions.length ? "Показать результат" : "Далее"}</button>`)}
    ${notice}</form></section>`, backLink("#tests", "Все тесты"));
}

function scales(profile) {
  if (Array.isArray(profile.domains)) {
    return `<div class="result-scales">${profile.domains.map(domain => `<details>
      <summary>${escape(domain.name)}: ${numberFormat.format(domain.score)}</summary>
      <dl>${domain.facets.map(facet => `<dt>${escape(facet.name)}</dt><dd>${numberFormat.format(facet.score)}</dd>`).join("")}</dl>
    </details>`).join("")}</div>`;
  }
  if (profile.test_id === 2) {
    return `<dl class="result-scales">${[
      ["Экстраверсия", profile.extraversion], ["Нейротизм", profile.neuroticism], ["Шкала искренности", profile.control],
    ].map(([title, score]) => `<div class="score"><dt>${title}</dt><dd>${numberFormat.format(score)}</dd></div>`).join("")}</dl>`;
  }
  throw new Error("Unsupported result");
}

function resultPage() {
  const save = result.saved
    ? '<p class="status">Результат сохранён в истории.</p>'
    : session?.signed_in
      ? actions(button("save", "Сохранить в историю", true))
      : '<p class="status">Для сохранения следующего прохождения войдите через Telegram перед тестом.</p>';
  return page("Результат: " + result.name, `<section class="panel step">${scales(result.profile)}${save}
    ${notice}</section>`, backLink("#tests", "Все тесты"));
}

function historyPage(rows, offset) {
  if (!session.signed_in) {
    return page("Моя история", `<div class="panel step">
      <p>${session.history_enabled ? "Войдите с тем же аккаунтом Telegram, которым пользуетесь в боте." : "Вход через Telegram пока недоступен."}</p>
      ${currentRoute()[1] === "login-error" ? '<p class="error">Войти не удалось. Попробуйте ещё раз.</p>' : ""}
      ${session.history_enabled ? actions(link("/auth/login", "Войти через Telegram", true)) : ""}</div>`);
  }
  const rowsHtml = rows.slice(0, pageSize).map(row => `<article class="panel row"><div>
    <h3>${escape(row.test_name)}</h3><p>${escape(dateFormat.format(new Date(row.completed_at)))}</p>
    </div>${actions(link("#attempt/" + encodeURIComponent(row.attempt_id) + "/" + offset, "Открыть"))}</article>`).join("");
  return page("Моя история", `<div class="stack">${rowsHtml || "<p>Пока нет сохранённых результатов.</p>"}</div>
    ${actions(offset ? link("#history/" + Math.max(0, offset - pageSize), "Предыдущая страница") : "",
      rows.length > pageSize ? link("#history/" + (offset + pageSize), "Следующая страница") : "",
      button("logout", "Выйти"))}${notice}`);
}

function savedAttempt(attempt, offset) {
  return page(attempt.test_name, `<section class="panel step">
    <p>${escape(dateFormat.format(new Date(attempt.completed_at)))}</p>${scales(attempt.profile)}
    ${actions(button("delete", "Удалить из истории"))}${notice}</section>`,
    backLink("#history/" + offset, "Моя история"));
}

function setNotice(message, isError = false) {
  const output = main.querySelector("[data-notice]");
  if (!output) return;
  output.textContent = message;
  output.classList.toggle("error", isError);
}

function errorMessage(error) {
  return ({
    401: "Сеанс закончился. Войдите через Telegram снова.",
    404: "Запись или тест больше недоступны.",
    409: "Не удалось сохранить прохождение. Начните тест заново.",
    422: "Сервис отклонил ответы. Проверьте ответы или начните тест заново.",
    501: "Расчёт результата для этого теста недоступен.",
  })[error.status] ?? "Сервис временно недоступен. Попробуйте ещё раз.";
}

function offsetFrom(value) {
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
}

async function render() {
  const [route, id, previousOffset] = currentRoute();
  const navigation = ++visit;
  busy = false;
  const section = { test: "tests", attempt: "history" }[route] ?? route;
  for (const item of site.querySelectorAll("header nav a")) {
    if (item.hash === "#" + section) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  display('<section class="inner"><p role="status">Загрузка…</p></section>', false);
  try {
    let markup;
    switch (route) {
      case "tests":
        markup = catalogue(await request("/api/tests"));
        break;
      case "test": {
        if (!/^\d+$/.test(id ?? "")) throw new RequestError(404);
        if (String(draft?.test.id) !== id) {
          const [test] = await Promise.all([request("/api/tests/" + id), getSession()]);
          if (navigation !== visit) return;
          draft = { test, index: 0, answers: new Map(), id: crypto.randomUUID(), started: false };
        }
        markup = draft.started ? question() : intro(draft.test);
        break;
      }
      case "result":
        markup = result ? resultPage() : page("Результат недоступен", actions(link("#tests", "К тестам")));
        break;
      case "history": {
        await getSession();
        const offset = offsetFrom(id);
        const rows = session.signed_in ? await request("/api/history?offset=" + offset) : [];
        if (navigation !== visit) return;
        if (session.signed_in && offset && !rows.length) {
          location.replace("#history");
          return;
        }
        markup = historyPage(rows, offset);
        break;
      }
      case "attempt":
        await getSession();
        if (!session.signed_in) {
          if (navigation === visit) location.replace("#history");
          return;
        }
        markup = savedAttempt(await request("/api/history/" + encodeURIComponent(id ?? "")), offsetFrom(previousOffset));
        break;
      case "booking":
        markup = inDevelopment("Консультации");
        break;
      case "materials":
        markup = inDevelopment(Object.hasOwn(materialPages, id) ? materialPages[id] : "Материалы");
        break;
      case "admin":
        markup = inDevelopment("Панель психолога");
        break;
      case "about":
        await getSession().catch(() => {});
        markup = inDevelopment("О психологе", '<div class="about-grid stack">' + portrait() + "</div>");
        break;
      default:
        await getSession().catch(() => {});
        markup = home();
    }
    if (navigation === visit) display(markup);
  } catch (error) {
    if (navigation !== visit) return;
    if (error.status === 401) {
      session = null;
      if (route === "attempt") {
        location.replace("#history");
        return;
      }
      await getSession().catch(() => {});
      if (navigation === visit && session && !session.signed_in) {
        display(historyPage([], 0));
        return;
      }
    }
    if (navigation === visit) display(page("Не удалось открыть страницу",
      `<p class="error">${errorMessage(error)}</p>${actions(button("retry", "Повторить"), link("#home", "На главную"))}`));
  }
}

async function submitAnswers(event) {
  const form = event.target.closest("form[data-answers]");
  if (!form) return;
  event.preventDefault();
  if (busy) return;
  const attempt = draft;
  const currentQuestion = attempt.test.questions[attempt.index];
  const value = Number(new FormData(form).get("value"));
  if (!(currentQuestion.answer_scale ?? attempt.test.answer_scale).some(option => option.value === value)) return;
  attempt.answers.set(currentQuestion.id, value);

  if (attempt.index < attempt.test.questions.length - 1) {
    attempt.index += 1;
    display(question());
    return;
  }

  const navigation = visit;
  const submit = form.querySelector('button[type="submit"]');
  const body = { answers: Array.from(attempt.answers, ([question_id, value]) => ({ question_id, value })) };
  busy = true;
  submit.disabled = true;
  setNotice("Рассчитываем результат…");
  try {
    const profile = await request(`/api/tests/${attempt.test.id}/results`, { method: "POST", body });
    if (navigation !== visit) return;
    result = { id: attempt.id, testId: attempt.test.id, name: attempt.test.name, body, profile };
    draft = null;
    location.hash = "result";
  } catch (error) {
    if (navigation === visit) setNotice(errorMessage(error), true);
  } finally {
    if (navigation === visit) {
      busy = false;
      submit.disabled = false;
    }
  }
}

main.addEventListener("submit", submitAnswers);
main.addEventListener("click", async event => {
  const control = event.target.closest("button[data-action]");
  if (!control || busy) return;
  const action = control.dataset.action;
  if (action === "start") {
    draft.started = true;
    display(question());
  } else if (action === "previous") {
    draft.index -= 1;
    display(question());
  } else if (action === "retry") {
    await render();
  } else if (action === "delete") {
    const [, id, offset] = currentRoute();
    pendingDelete = { id, offset: offsetFrom(offset), navigation: visit };
    dialog.returnValue = "";
    dialog.showModal();
  } else if (action === "save" || action === "logout") {
    const navigation = visit;
    busy = true;
    control.disabled = true;
    try {
      if (action === "logout") {
        await request("/auth/logout", { method: "POST" });
        session = null;
        result = null;
        draft = null;
        await render();
      } else {
        const active = result;
        const saved = await request(`/api/history/${active.id}?test_id=${active.testId}`, { method: "POST", body: active.body });
        active.saved = true;
        active.body = null;
        active.profile = saved.profile;
        if (navigation === visit) display(resultPage());
      }
    } catch (error) {
      if (navigation === visit) setNotice(errorMessage(error), true);
    } finally {
      if (navigation === visit) {
        busy = false;
        control.disabled = false;
      }
    }
  }
});

dialog.addEventListener("close", async () => {
  const candidate = pendingDelete;
  pendingDelete = null;
  if (!candidate || dialog.returnValue !== "delete" || candidate.navigation !== visit) return;
  busy = true;
  const control = main.querySelector('[data-action="delete"]');
  control.disabled = true;
  setNotice("Удаляем результат…");
  try {
    await request("/api/history/" + encodeURIComponent(candidate.id), { method: "DELETE" });
    if (candidate.navigation === visit) location.hash = "#history/" + candidate.offset;
  } catch (error) {
    if (candidate.navigation === visit) {
      if (error.status === 404) location.hash = "#history/" + candidate.offset;
      else setNotice(errorMessage(error), true);
    }
  } finally {
    if (candidate.navigation === visit) {
      busy = false;
      control.disabled = false;
    }
  }
});

function themePreference() {
  try { return localStorage.getItem("psychonavigator-theme") === "dark" ? "dark" : "light"; }
  catch { return "light"; }
}

function applyTheme(theme) {
  site.dataset.theme = theme;
  document.documentElement.dataset.theme = theme;
  themeButton.setAttribute("aria-pressed", String(theme === "dark"));
  themeButton.textContent = theme === "dark" ? "Светлая тема" : "Тёмная тема";
}

themeButton.addEventListener("click", () => {
  const theme = site.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(theme);
  try { localStorage.setItem("psychonavigator-theme", theme); } catch { /* Current page still updates. */ }
});
document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  main.focus();
});
window.addEventListener("hashchange", () => {
  window.scrollTo(0, 0);
  void render();
});
applyTheme(themePreference());
void render();
