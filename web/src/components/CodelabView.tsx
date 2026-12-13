import { memo, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleCheck,
  Clock,
  CodeXml,
  Copy,
  List,
  Terminal,
} from "lucide-react";
import { CHAPTERS } from "../lib/chapters";
import { sound } from "../lib/sound";
import "./codelab.css";

const storageKey = "aegis-lab-progress";
function progress() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return CHAPTERS.filter((c) => Array.isArray(saved) && saved.includes(c.id)).map((c) => c.id);
  } catch {
    return [];
  }
}

function CopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState("Copy");
  useEffect(() => {
    if (label === "Copy") return;
    const timer = setTimeout(() => setLabel("Copy"), 2000);
    return () => clearTimeout(timer);
  }, [label]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLabel("Copied");
      sound("click");
    } catch {
      setLabel("Select to copy");
    }
  }
  return (
    <button onClick={copy}>
      {label === "Copied" ? <Check /> : <Copy />}
      {label}
    </button>
  );
}

function highlight(line: string) {
  return line
    .split(
      /(#.*|\/\*.*?\*\/|"[^"]*"|\b(?:while|struct|float|int|uint64_t|cd|make|source)\b|\w+(?=\()|\s-[\w.-]+)/g,
    )
    .map((token, i) => {
      if (i % 2 === 0) return token;
      const kind =
        token.startsWith("#") || token.startsWith("/*")
          ? "comment"
          : token.startsWith('"')
            ? "literal"
            : token.startsWith(" ")
              ? "flag"
              : "fn";
      return (
        <span key={i} className={kind}>
          {token}
        </span>
      );
    });
}
export const CodelabView = memo(function CodelabView() {
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(progress);
  const [expanded, setExpanded] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const chapter = CHAPTERS[index];
  const complete = done.includes(chapter.id);
  const last = index === CHAPTERS.length - 1;
  function select(i: number) {
    sound("click");
    setIndex(i);
    setExpanded(false);
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }
  function mark() {
    const next = complete ? done.filter((n) => n !== chapter.id) : [...done, chapter.id];
    sound(complete ? "click" : "recover");
    setDone(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* Session-only progress */
    }
  }
  return (
    <main className="wrap lab">
      <aside className={expanded ? "expanded" : ""}>
        <div className="course">
          <div className="micro">
            <CodeXml />
            Developer series
          </div>
          <h2>QNX 8.0 Codelab</h2>
          <div className="progress">
            <div>
              {CHAPTERS.map((c) => (
                <i key={c.id} className={done.includes(c.id) ? "done" : ""} />
              ))}
            </div>
            <span>
              {done.length} / {CHAPTERS.length} complete
            </span>
          </div>
        </div>
        <button className="syllabus" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <List />
          Chapters
          <ChevronDown />
        </button>
        <ol>
          {CHAPTERS.map((c, i) => (
            <li key={c.id}>
              <button aria-current={i === index ? "step" : undefined} onClick={() => select(i)}>
                <span className="number">
                  {done.includes(c.id) ? <Check /> : String(i + 1).padStart(2, "0")}
                </span>
                <span>
                  {c.title.replace(/^\d+\.\s*/, "")}
                  <small>{c.duration}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </aside>
      <article>
        <div className="chapter-meta micro">
          Chapter {String(index + 1).padStart(2, "0")}
          <span>
            <Clock />
            {chapter.duration}
          </span>
        </div>
        <h1 ref={heading} tabIndex={-1}>
          {chapter.title.replace(/^\d+\.\s*/, "")}
        </h1>
        <div key={chapter.id} className="lesson">
          <p>{chapter.summary}</p>
          <div className="concepts">
            {chapter.concepts.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <div className="editor">
            <div className="bar">
              <CodeXml />
              {chapter.codeTitle}
              <CopyButton text={chapter.code} />
            </div>
            <pre tabIndex={0}>
              <code>
                {chapter.code.split("\n").map((line, i) => (
                  <span className="line" key={i} data-number={i + 1}>
                    {highlight(line)}
                    {"\n"}
                  </span>
                ))}
              </code>
            </pre>
          </div>
          <div className="editor verify">
            <div className="bar">
              <Terminal />
              Check your work
              <CopyButton text={chapter.verifyCmd} />
            </div>
            <pre tabIndex={0}>
              <code>
                <span className="prompt">$ </span>
                {chapter.verifyCmd}
              </code>
            </pre>
            <div className="micro">Example output</div>
            <pre tabIndex={0}>
              <code>{chapter.verifyOut}</code>
            </pre>
          </div>
          <div className="lesson-actions">
            <button disabled={!index} onClick={() => select(index - 1)}>
              <ArrowLeft />
              Previous
            </button>
            <button aria-pressed={complete} onClick={mark}>
              <CircleCheck />
              {complete ? "Completed" : "Mark complete"}
            </button>
            <button
              disabled={last && complete}
              onClick={() => {
                if (!complete) mark();
                if (!last) select(index + 1);
              }}
            >
              {last ? "Finish" : "Next"}
              <ArrowRight />
            </button>
          </div>
        </div>
      </article>
    </main>
  );
});
