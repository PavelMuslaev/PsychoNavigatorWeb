import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { Catalogue, TestPage } from "./questionnaires";
import "./styles.css";

const psychologist = "Муслаев Владимир Владимирович";
const materials = [
  ["article", "Статьи"],
  ["video", "Видеоподкасты"],
  ["book", "Книги"],
] as const;

function Portrait() {
  const url = import.meta.env.VITE_PORTRAIT_URL?.trim() || `${import.meta.env.BASE_URL}portrait.jpg`;
  const [failed, setFailed] = useState(false);
  return (
    <figure>
      <span className="portrait-photo">
        {url && !failed ? (
          <img src={url} alt="Портрет Владимира Муслаева" width="1086" height="1448"
            onError={() => setFailed(true)} />
        ) : <span aria-hidden="true">ВМ</span>}
      </span>
      <figcaption className="portrait-name"><strong>{psychologist}</strong>Психолог</figcaption>
    </figure>
  );
}

function Home() {
  return (
    <>
      <section className="home-portrait">
        <div className="hero-copy">
          <h1>Психология для повседневной жизни</h1>
          <p className="lead">Помогаю лучше понять себя и свои отношения с другими.</p>
          <div className="actions">
            <Link className="button primary" to="/tests">Пройти тест</Link>
            <Link className="button" to="/booking">Консультации</Link>
          </div>
        </div>
        <Portrait />
      </section>
      <section className="home-band">
        <div className="band-title"><h2>Психологические тесты</h2><span>Без регистрации</span></div>
        <div className="actions">
          <Link className="button" to="/tests">Каталог тестов</Link>
          <Link className="button" to="/history">Моя история</Link>
        </div>
      </section>
      <section className="quick-links">
        <h2><Link to="/materials">Материалы</Link></h2>
        {materials.map(([key, title]) => <Link key={key} to={`/materials/${key}`}>{title}</Link>)}
      </section>
    </>
  );
}

function InDevelopment({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="inner">
      <Link className="back" to="/">На главную</Link>
      <h1>{title}</h1>
      <p className="lead">Находится в разработке.</p>
      {children}
    </section>
  );
}

function initialTheme() {
  try {
    return localStorage.getItem("psychonavigator-theme") === "dark";
  } catch {
    return false;
  }
}

function App() {
  const [dark, setDark] = useState(initialTheme);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    try {
      localStorage.setItem("psychonavigator-theme", dark ? "dark" : "light");
    } catch {
      // Theme remains available in this tab when storage is blocked.
    }
  }, [dark]);

  useEffect(() => {
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <>
      <a className="skip" href="#content" onClick={(event) => {
        event.preventDefault();
        main.current?.focus();
      }}>К содержимому</a>
      <div className="viewport">
        <div className="site" data-theme={dark ? "dark" : "light"}>
          <header className="site-header">
            <Link className="brand" to="/">ПсихНавигатор</Link>
            <nav aria-label="Основная навигация">
              <NavLink to="/about">О психологе</NavLink>
              <NavLink to="/tests">Тесты</NavLink>
              <NavLink to="/materials">Материалы</NavLink>
              <NavLink to="/history">Моя история</NavLink>
              <button type="button" className="theme" aria-pressed={dark} onClick={() => setDark(!dark)}>
                Тёмная тема
              </button>
            </nav>
          </header>
          <main id="content" tabIndex={-1} ref={main}>
            <Routes>
              <Route index element={<Home />} />
              <Route path="/home" element={<Home />} />
              <Route path="/about" element={<InDevelopment title="О психологе">
                <div className="about-grid stack"><Portrait /></div>
              </InDevelopment>} />
              <Route path="/tests" element={<Catalogue />} />
              <Route path="/tests/:id" element={<TestPage />} />
              <Route path="/test/:id" element={<TestPage />} />
              <Route path="/history" element={<InDevelopment title="Моя история">
                <p className="status">История станет доступна после подключения входа через Telegram в API.</p>
              </InDevelopment>} />
              <Route path="/booking" element={<InDevelopment title="Консультации" />} />
              <Route path="/materials" element={<InDevelopment title="Материалы" />} />
              {materials.map(([key, title]) => (
                <Route key={key} path={`/materials/${key}`} element={<InDevelopment title={title} />} />
              ))}
              <Route path="/admin" element={<InDevelopment title="Панель психолога" />} />
              <Route path="*" element={<section className="inner">
                <h1>Страница не найдена</h1><Link className="back" to="/">На главную</Link>
              </section>} />
            </Routes>
          </main>
          <footer className="site-footer">
            <Link className="brand" to="/">ПсихНавигатор</Link>
            <Link to="/booking">Консультации</Link>
            <Link to="/admin">Панель психолога</Link>
          </footer>
        </div>
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><HashRouter><App /></HashRouter></StrictMode>,
);
