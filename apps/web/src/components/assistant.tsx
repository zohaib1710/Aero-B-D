import { Textarea } from '@/components/ui/textarea';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
const Markdown = lazy(() => import('react-markdown'));
import {
  ArrowUp,
  ArrowUpRight,
  Sparkles,
  Square,
  RotateCcw,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import {
  assistantEvent,
  type AssistantContext,
  type AssistantAvailability,
  type AssistantEvent,
} from '@aero-group/contracts';
import { api, csrf, ApiError } from '@/lib/api';
import { money } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
type Done = Extract<AssistantEvent, { type: 'done' }>;
type Turn = { question: string; text: string; done?: Done; error?: string; code?: string };
export function pageContext(path: string, search: string): AssistantContext | undefined {
  const match = path.match(/^\/(customers|sales)\/(\d+)$/);
  if (match) return { kind: match[1] === 'sales' ? 'sale' : 'customer', id: Number(match[2]) };
  if (path === '/' || path === '/sales') {
    const p = new URLSearchParams(search);
    const ctx: AssistantContext = { kind: 'dashboard' };
    for (const k of ['floor_id', 'type_id'] as const) {
      const v = p.get(k);
      if (v && /^\d+$/.test(v) && Number(v) > 0) ctx[k] = Number(v);
    }
    const status = p.get('status');
    if (status === 'overdue' || status === 'pending' || status === 'complete') ctx.status = status;
    if (p.get('q')) ctx.q = p.get('q')!.slice(0, 150);
    return ctx;
  }
}
export function Assistant() {
  const location = useLocation();
  const [open, setOpen] = useState(false),
    [text, setText] = useState(''),
    [useContext, setUseContext] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState('');
  const conversation = useRef<string | undefined>(undefined),
    abort = useRef<AbortController | undefined>(undefined),
    lastActivity = useRef(Date.now());
  const end = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    launcher = useRef<HTMLButtonElement>(null);
  const availability = useQuery({
    queryKey: ['assistant-availability'],
    queryFn: () => api<AssistantAvailability>('/assistant'),
    enabled: open,
    retry: false,
    staleTime: 15000,
  });
  const context = pageContext(location.pathname, location.search);
  useEffect(() => {
    if (open) void import('react-markdown');
  }, [open]);
  const clear = () => {
    abort.current?.abort();
    const id = conversation.current;
    conversation.current = undefined;
    if (id) void api(`/assistant/conversations/${id}`, { method: 'DELETE' }).catch(() => {});
    setTurns([]);
    setBusy(false);
    setProgress('');
    lastActivity.current = Date.now();
  };
  useEffect(() => {
    const interval = setInterval(() => {
      if (Date.now() - lastActivity.current > 30 * 60 * 1000) clear();
    }, 15000);
    const cleanup = () => {
      abort.current?.abort();
      if (conversation.current) {
        const id = conversation.current;
        conversation.current = undefined;
        void csrf()
          .then((token) =>
            fetch(`/api/v1/assistant/conversations/${id}`, {
              method: 'DELETE',
              credentials: 'same-origin',
              headers: { 'X-CSRF-Token': token },
              keepalive: true,
            }),
          )
          .catch(() => {});
      }
    };
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('aero:unauthorized', clear);
    return () => {
      clearInterval(interval);
      cleanup();
      window.removeEventListener('pagehide', cleanup);
      window.removeEventListener('aero:unauthorized', clear);
    };
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns, progress]);
  const update = (change: Partial<Turn>) =>
    setTurns((previous) =>
      previous.map((turn, i) => (i === previous.length - 1 ? { ...turn, ...change } : turn)),
    );
  async function ask(question = text) {
    question = question.trim();
    if (!question || busy || !availability.data?.available) return;
    if (Date.now() - lastActivity.current > 30 * 60 * 1000) clear();
    lastActivity.current = Date.now();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setText('');
    setProgress('Connecting securely…');
    setTurns((previous) => [...previous, { question, text: '' }]);
    let answer = '',
      done = false;
    try {
      if (!conversation.current)
        conversation.current = (
          await api<{ id: string }>('/assistant/conversations', {
            method: 'POST',
            body: {},
            signal: controller.signal,
          })
        ).id;
      const response = await fetch(
        `/api/v1/assistant/conversations/${conversation.current}/messages`,
        {
          method: 'POST',
          signal: controller.signal,
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': await csrf() },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            message: question,
            ...(useContext && context ? { context } : {}),
          }),
        },
      );
      if (!response.ok) {
        const error = (await response.json()).error;
        throw new ApiError(response.status, error.code, error.message, [], error.requestId);
      }
      if (!response.body) throw new Error('The assistant response was interrupted.');
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const r = await reader.read();
          buffer += decoder.decode(r.value, { stream: !r.done });
          let n: number;
          while ((n = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, n).trim();
            buffer = buffer.slice(n + 1);
            if (!line.startsWith('data:')) continue;
            const event = assistantEvent.parse(JSON.parse(line.slice(5)));
            if (event.type === 'progress') setProgress(event.message);
            if (event.type === 'delta') {
              answer += event.text;
              update({ text: answer });
            }
            if (event.type === 'error')
              throw new ApiError(503, event.code, event.message, [], event.requestId);
            if (event.type === 'done') {
              done = true;
              update({ done: event });
              availability.refetch();
            }
          }
          if (r.done) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (!done) throw new Error('The answer was interrupted. Please retry.');
    } catch (error) {
      const e = error as Error;
      if (
        error instanceof ApiError &&
        [
          'AI_ACCESS_CHANGED',
          'AI_SESSION_EXPIRED',
          'AI_CHAT_LIMIT',
          'ACCOUNT_DISABLED',
          'LOGIN_REQUIRED',
          'SESSION_EXPIRED',
        ].includes(error.code)
      ) {
        const id = conversation.current;
        conversation.current = undefined;
        setTurns([{ question, text: '', error: e.message, code: error.code }]);
        if (id) void api(`/assistant/conversations/${id}`, { method: 'DELETE' }).catch(() => {});
      } else
        update({
          text: '',
          done: undefined,
          error: controller.signal.aborted ? 'Answer stopped. You can retry.' : e.message,
          code: error instanceof ApiError ? error.code : undefined,
        });
      if (error instanceof ApiError && (error.status === 401 || error.code === 'ACCOUNT_DISABLED'))
        window.dispatchEvent(new Event('aero:unauthorized'));
    } finally {
      if (abort.current === controller) {
        setBusy(false);
        setProgress('');
        lastActivity.current = Date.now();
        abort.current = undefined;
        void availability.refetch();
      }
    }
  }
  const suggestions =
    useContext && context?.kind === 'customer'
      ? ['Explain this customer’s outstanding balance.', 'Show this customer’s permitted sales.']
      : useContext && context?.kind === 'sale'
        ? ['Explain this sale’s balance and fees.', 'Show upcoming schedule payments.']
        : [
            'Which sales need attention?',
            'Summarize outstanding principal and fees.',
            'How do dashboard filters work?',
          ];
  return (
    <>
      <Button
        ref={launcher}
        variant="outline"
        className="ask-aero"
        onClick={() => {
          window.dispatchEvent(new Event('aero:assistant-open'));
          if (Date.now() - lastActivity.current > 30 * 60 * 1000) clear();
          setOpen(true);
          lastActivity.current = Date.now();
        }}
      >
        <Sparkles size={16} />
        <span>Ask Aero</span>
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          className="assistant-panel"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            launcher.current?.focus();
          }}
          onOpenAutoFocus={(e) => {
            if (input.current && !input.current.disabled) {
              e.preventDefault();
              input.current.focus();
            }
          }}
        >
          <SheetHeader className="assistant-heading">
            <div className="flex items-center gap-3">
              <span className="assistant-mark">
                <Sparkles size={21} />
              </span>
              <div>
                <SheetTitle>Aero Assistant</SheetTitle>
                <span className="assistant-caption">Your business, in focus</span>
              </div>
            </div>
            <SheetDescription>
              Read-only answers from records you’re permitted to access.
            </SheetDescription>
          </SheetHeader>
          <div className="assistant-toolbar">
            <span>
              <ShieldCheck size={13} /> Private session
            </span>
            <Button variant="ghost" size="sm" onClick={clear} disabled={busy}>
              <Plus size={14} />
              New chat
            </Button>
          </div>
          <div className="assistant-messages" aria-label="Conversation">
            {!turns.length && (
              <div className="assistant-welcome">
                <span className="eyebrow">A little clarity goes a long way</span>
                <h2>
                  What would you like
                  <br />
                  to understand?
                </h2>
                <p>
                  Explore balances, find sales requiring attention, or get help using Aero Group.
                </p>
                <div className="assistant-suggestions">
                  {suggestions.map((question) => (
                    <button
                      key={question}
                      disabled={!availability.data?.available || busy}
                      onClick={() => void ask(question)}
                    >
                      {question}
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {availability.isPending && (
              <p className="muted text-sm" role="status">
                Checking assistant availability…
              </p>
            )}
            {(availability.error || availability.data?.available === false) && (
              <div className="assistant-notice" role="status">
                {availability.data?.reason || 'Could not connect to the assistant.'}
                <Button variant="ghost" size="sm" onClick={() => availability.refetch()}>
                  Check again
                </Button>
              </div>
            )}
            {turns.map((turn, i) => (
              <article key={i} className="assistant-turn">
                <div className="assistant-question">{turn.question}</div>
                <div className="assistant-answer">
                  {turn.text && (
                    <Suspense
                      fallback={
                        <p className="muted" role="status">
                          Formatting answer…
                        </p>
                      }
                    >
                      <Markdown
                        skipHtml
                        components={{
                          a: ({ children }) => <span>{children}</span>,
                          img: () => null,
                          h1: ({ children }) => <h3>{children}</h3>,
                          h2: ({ children }) => <h3>{children}</h3>,
                        }}
                      >
                        {turn.text.replace(/\[S\d+\]/g, (ref) =>
                          turn.done?.sources.some((s) => `[${s.id}]` === ref) ? ref : '',
                        )}
                      </Markdown>
                    </Suspense>
                  )}
                  {turn.done && (
                    <>
                      <div className="assistant-facts">
                        {turn.done.facts.map((fact, j) => (
                          <div key={j}>
                            <span>
                              {fact.label} <small>[{fact.sourceId}]</small>
                            </span>
                            <strong>{fact.money ? money(fact.value) : fact.value}</strong>
                          </div>
                        ))}
                      </div>
                      <div className="assistant-sources">
                        {turn.done.sources.map((source) => (
                          <Link key={source.id} to={source.href} onClick={() => setOpen(false)}>
                            [{source.id}] {source.label}
                            <ArrowUpRight size={12} />
                          </Link>
                        ))}
                      </div>
                      <p className="assistant-evidence">
                        {turn.done.scope}
                        <br />
                        Retrieved{' '}
                        {new Date(turn.done.retrievedAt).toLocaleString('en-PK', {
                          timeZone: 'Asia/Karachi',
                        })}{' '}
                        PKT
                      </p>
                    </>
                  )}
                  {turn.error && (
                    <div className="assistant-notice" role="alert">
                      <p>{turn.error}</p>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void ask(turn.question)}
                      >
                        <RotateCcw size={13} />
                        Retry
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            ))}
            <div role="status" className="assistant-progress">
              {busy && (
                <>
                  <span className="assistant-pulse" />
                  {progress}
                </>
              )}
            </div>
            <div ref={end} />
          </div>
          <form
            className="assistant-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void ask();
            }}
          >
            {context && (
              <label className="assistant-context">
                <input
                  type="checkbox"
                  checked={useContext}
                  onChange={(e) => setUseContext(e.target.checked)}
                />
                Use current{' '}
                {context.kind === 'dashboard'
                  ? 'dashboard filters'
                  : `${context.kind} #${context.id}`}
              </label>
            )}
            <label className="sr-only" htmlFor="assistant-question">
              Ask Aero a question
            </label>
            <div className="assistant-input">
              <Textarea
                id="assistant-question"
                ref={input}
                value={text}
                maxLength={4000}
                rows={2}
                placeholder="Ask about your business…"
                disabled={!availability.data?.available}
                onChange={(e) => {
                  setText(e.target.value);
                  lastActivity.current = Date.now();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void ask();
                  }
                }}
              />
              {busy ? (
                <Button
                  type="button"
                  size="icon"
                  aria-label="Stop answer"
                  onClick={() => abort.current?.abort()}
                >
                  <Square size={15} />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send question"
                  disabled={
                    !text.trim() ||
                    !availability.data?.available ||
                    availability.data.remaining === 0
                  }
                >
                  <ArrowUp size={18} />
                </Button>
              )}
            </div>
            <p className="assistant-evidence">
              AI can make mistakes. Verify figures using linked records. Don’t enter credentials or
              CNIC.
              <br />
              {availability.data?.available
                ? `${availability.data.remaining} of ${availability.data.dailyLimit} questions remaining today · Chats are not saved`
                : 'Your application remains available while AI is offline.'}
            </p>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
