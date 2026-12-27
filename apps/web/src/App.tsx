import { useEffect, useMemo, useState } from "react";
import {
  getSession,
  nextHand,
  sendAction,
  showReview,
  startSession,
  type OpponentId,
  type SessionPayload,
} from "./api";
import { AuthScreen } from "./AuthScreen";
import { restoreSession, signOut, type CognitoSession } from "./auth";
import { connectPlaySocket } from "./socket";

const OPPONENTS: Array<{ id: OpponentId; name: string; blurb: string }> = [
  { id: "recreational", name: "Recreational", blurb: "Loose, passive, calls too much" },
  { id: "amateur", name: "Aggressive amateur", blurb: "Overbluffs and overbets" },
  { id: "tag", name: "TAG regular", blurb: "Tight, straightforward, harder to bluff" },
  { id: "gto", name: "GTO", blurb: "Samples the trained abstract solver" },
  { id: "exploiter", name: "Exploiter", blurb: "Starts from GTO and attacks your leaks" },
];

const SUIT: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

function bb(chips: number): string {
  return `${(chips / 100).toFixed(1)} bb`;
}

function CardView({ code, hidden = false }: { code?: string | null; hidden?: boolean }) {
  if (hidden || !code) {
    return <div className="card back">🂠</div>;
  }
  const rank = code[0] === "T" ? "10" : code[0];
  const suit = code[1] ?? "s";
  const red = suit === "h" || suit === "d";
  return (
    <div className={`card ${red ? "red" : "black"}`}>
      <span>{rank}</span>
      <span>{SUIT[suit]}</span>
    </div>
  );
}

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authSession, setAuthSession] = useState<CognitoSession | null>(null);
  const [opponent, setOpponent] = useState<OpponentId>("tag");
  const [demoOpponent, setDemoOpponent] = useState<OpponentId>("recreational");
  const [hiddenCoach, setHiddenCoach] = useState(false);
  const [mode, setMode] = useState<"play" | "demo">("play");
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [betTo, setBetTo] = useState(300);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void restoreSession().then((next) => {
      if (cancelled) return;
      setAuthSession(next);
      setAuthReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authSession) return;
    let socket: WebSocket | null = null;
    let closed = false;
    void getSession()
      .then((next) => {
        if (!closed) setSession(next);
      })
      .catch((err) => {
        if (!closed) setError(err instanceof Error ? err.message : "Could not load your table");
      });
    void connectPlaySocket()
      .then((next) => {
        if (closed) {
          next.close();
          return;
        }
        socket = next;
        next.addEventListener("close", () => {
          if (!closed) setError("The play socket disconnected. Refresh and sign in again.");
        });
      })
      .catch((err) => {
        if (!closed) setError(err instanceof Error ? err.message : "Could not open the play socket");
      });
    return () => {
      closed = true;
      socket?.close();
    };
  }, [authSession]);

  const hand = session?.hand ?? null;
  const hero = hand?.players[0];
  const villain = hand?.players[1];
  const legal = hand?.legal;
  const heroTurn = Boolean(session?.mode === "play" && hand && hand.street !== "complete" && hand.toAct === 0);

  const slider = useMemo(() => {
    if (!legal) return { min: 0, max: 0 };
    return { min: legal.minTo, max: legal.maxTo };
  }, [legal]);

  async function run(task: () => Promise<SessionPayload>) {
    setBusy(true);
    setError(null);
    try {
      const next = await task();
      setSession(next);
      if (next.hand?.legal) {
        const open =
          next.hand.street === "preflop" && next.hand.currentBet <= 100
            ? 250
            : Math.max(next.hand.legal.minTo, Math.round(next.hand.pot / 2));
        setBetTo(Math.min(next.hand.legal.maxTo, Math.max(next.hand.legal.minTo, open)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (!authReady) {
    return (
      <div className="app">
        <p className="hint">Checking sign-in…</p>
      </div>
    );
  }

  if (!authSession) {
    return <AuthScreen onSignedIn={setAuthSession} />;
  }

  return (
    <div className="app">
      <header>
        <div>
          <p className="eyebrow">Heads-up No-Limit Hold'em</p>
          <h1>GTO Coach</h1>
        </div>
        <div className="header-side">
          <p className="lede">
            Play 100 bb heads-up against opponents with different skill and rationality. The coach grades each decision
            against an abstracted MCCFR strategy.
          </p>
          <div className="account">
            <span>{authSession.email}</span>
            <button
              type="button"
              onClick={() => {
                signOut();
                setAuthSession(null);
                setSession(null);
                setError(null);
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <section className="controls">
        <label>
          Mode
          <select value={mode} onChange={(event) => setMode(event.target.value as "play" | "demo")}>
            <option value="play">Play a seat</option>
            <option value="demo">Watch GTO vs opponent</option>
          </select>
        </label>
        <label>
          {mode === "play" ? "Opponent" : "GTO opponent"}
          <select
            value={mode === "play" ? opponent : demoOpponent}
            onChange={(event) =>
              mode === "play"
                ? setOpponent(event.target.value as OpponentId)
                : setDemoOpponent(event.target.value as OpponentId)
            }
          >
            {OPPONENTS.filter((item) => mode === "play" || item.id !== "gto").map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={hiddenCoach} onChange={(event) => setHiddenCoach(event.target.checked)} />
          Hide coach until the hand ends
        </label>
        <button
          disabled={busy}
          onClick={() =>
            run(() =>
              startSession({
                opponent,
                hiddenCoach,
                mode,
                demoOpponent,
              }),
            )
          }
        >
          {session ? "New session" : "Start session"}
        </button>
      </section>

      {error ? <p className="error">{error}</p> : null}

      <main>
        <section className="table-wrap">
          <div className="table">
            <div className="seat villain">
              <div className="meta">
                <strong>{session?.mode === "demo" ? OPPONENTS.find((item) => item.id === session.demoOpponent)?.name : OPPONENTS.find((item) => item.id === session?.opponent)?.name ?? "Villain"}</strong>
                <span>{villain ? bb(villain.stack) : "100.0 bb"}</span>
              </div>
              <div className="hole">
                <CardView code={villain?.hole?.[0]} hidden={!villain?.hole} />
                <CardView code={villain?.hole?.[1]} hidden={!villain?.hole} />
              </div>
              {hand?.button === 1 ? <span className="button">BTN</span> : null}
            </div>

            <div className="board">
              <div className="pot">Pot {hand ? bb(hand.pot) : "0.0 bb"}</div>
              <div className="cards">
                {[0, 1, 2, 3, 4].map((index) => (
                  <CardView key={index} code={hand?.board[index]} hidden={!hand?.board[index]} />
                ))}
              </div>
              <p className="street">{hand ? hand.street : "waiting"}</p>
              {hand?.result ? <p className="result">{hand.result.reason}</p> : null}
            </div>

            <div className="seat hero">
              <div className="hole">
                <CardView code={hero?.hole?.[0]} hidden={!hero?.hole} />
                <CardView code={hero?.hole?.[1]} hidden={!hero?.hole} />
              </div>
              <div className="meta">
                <strong>{session?.mode === "demo" ? "GTO" : "You"}</strong>
                <span>{hero ? bb(hero.stack) : "100.0 bb"}</span>
              </div>
              {hand?.button === 0 ? <span className="button">BTN</span> : null}
            </div>
          </div>

          {heroTurn && legal ? (
            <div className="actions">
              {legal.fold ? (
                <button disabled={busy} onClick={() => run(() => sendAction({ type: "fold" }))}>
                  Fold
                </button>
              ) : null}
              {legal.check ? (
                <button disabled={busy} onClick={() => run(() => sendAction({ type: "check" }))}>
                  Check
                </button>
              ) : null}
              {legal.call ? (
                <button disabled={busy} onClick={() => run(() => sendAction({ type: "call" }))}>
                  Call {bb(legal.callAmount)}
                </button>
              ) : null}
              {legal.bet || legal.raise ? (
                <>
                  <input
                    type="range"
                    min={slider.min}
                    max={slider.max}
                    step={50}
                    value={Math.min(Math.max(betTo, slider.min), slider.max)}
                    onChange={(event) => setBetTo(Number(event.target.value))}
                  />
                  <button
                    disabled={busy}
                    onClick={() =>
                      run(() => sendAction({ type: legal.raise ? "raise" : "bet", amount: Math.min(Math.max(betTo, slider.min), slider.max) }))
                    }
                  >
                    {legal.raise ? "Raise to" : "Bet"} {bb(Math.min(Math.max(betTo, slider.min), slider.max))}
                  </button>
                </>
              ) : null}
              {legal.allin ? (
                <button disabled={busy} onClick={() => run(() => sendAction({ type: "allin" }))}>
                  All-in {bb(legal.allinTo)}
                </button>
              ) : null}
            </div>
          ) : null}

          {hand?.street === "complete" ? (
            <div className="actions">
              <button disabled={busy} onClick={() => run(() => nextHand())}>
                Next hand
              </button>
              {session?.hiddenCoach ? (
                <button disabled={busy} onClick={() => run(() => showReview())}>
                  Show review
                </button>
              ) : null}
            </div>
          ) : null}

          {session?.mode === "demo" && hand?.street === "complete" ? (
            <p className="hint">Demo mode auto-plays the next hand after you click Next hand.</p>
          ) : null}
        </section>

        <aside>
          <section className="panel">
            <h2>Coach</h2>
            {session?.advice ? (
              <>
                <p className="source">{session.advice.source === "blueprint" ? "Trained solver mix" : "Fallback mix"}</p>
                <p>{session.advice.reason}</p>
                <ul className="mix">
                  {session.advice.mix.map((item) => (
                    <li key={item.code}>
                      <span>{item.label}</span>
                      <strong>{(item.frequency * 100).toFixed(0)}%</strong>
                      <i style={{ width: `${Math.max(4, item.frequency * 100)}%` }} />
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>
                {session?.hiddenCoach
                  ? "Coach is hidden until the hand ends."
                  : hand?.street === "complete"
                    ? "Hand complete. Review the decisions below."
                    : "Start a session to see GTO advice."}
              </p>
            )}
            {session?.review?.length ? (
              <div className="review">
                <h3>This hand</h3>
                {session.review.map((grade, index) => (
                  <p key={index} className={grade.gtoMatch ? "ok" : "leak"}>
                    {grade.note}
                  </p>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel">
            <h2>Session</h2>
            <dl>
              <div>
                <dt>Hands</dt>
                <dd>{session?.handsPlayed ?? 0}</dd>
              </div>
              <div>
                <dt>Net</dt>
                <dd>{(session?.heroNetBb ?? 0).toFixed(1)} bb</dd>
              </div>
              <div>
                <dt>bb/100</dt>
                <dd>{(session?.bbPer100 ?? 0).toFixed(1)}</dd>
              </div>
              <div>
                <dt>GTO match</dt>
                <dd>{((session?.gtoMatchRate ?? 0) * 100).toFixed(0)}%</dd>
              </div>
            </dl>
            {session?.leaks?.length ? (
              <p>Largest leaks: {session.leaks.map((leak) => `${leak.label} ×${leak.count}`).join(", ")}</p>
            ) : (
              <p>No graded leaks yet.</p>
            )}
            {session?.blueprint ? (
              <p className="hint">
                Blueprint: {session.blueprint.infosets} infosets from {session.blueprint.iterations} iterations.
              </p>
            ) : (
              <p className="hint">No blueprint loaded yet. The server trains one on first start.</p>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}
