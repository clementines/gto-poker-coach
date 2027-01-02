import { useEffect, useMemo, useState } from "react";
import {
  askTableCoach,
  createTable,
  getSession,
  getTable,
  joinTable,
  leaveTable,
  nextHand,
  nextTableHand,
  sendAction,
  sendTableAction,
  showReview,
  showTableReview,
  startSession,
  type OpponentId,
  type SessionPayload,
  type TablePayload,
} from "./api";
import { AuthScreen } from "./AuthScreen";
import { restoreSession, signOut, type CognitoSession } from "./auth";
import { connectPlaySocket } from "./socket";
import { useTableSounds, useUnlockTableAudio } from "./useTableSounds";

const OPPONENTS: Array<{ id: OpponentId; name: string; blurb: string }> = [
  { id: "recreational", name: "Recreational", blurb: "Loose, passive, calls too much" },
  { id: "amateur", name: "Aggressive amateur", blurb: "Overbluffs and overbets" },
  { id: "tag", name: "TAG regular", blurb: "Tight, straightforward, harder to bluff" },
  { id: "gto", name: "GTO", blurb: "Samples the trained abstract solver" },
  { id: "exploiter", name: "Exploiter", blurb: "Starts from GTO and attacks your leaks" },
];

const SUIT: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

type PlayMode = "play" | "demo" | "friend";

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
  const [mode, setMode] = useState<PlayMode>("play");
  const [session, setSession] = useState<SessionPayload | null>(null);
  const [table, setTable] = useState<TablePayload | null>(null);
  const [inviteInput, setInviteInput] = useState("");
  const [betTo, setBetTo] = useState(300);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playReady, setPlayReady] = useState(false);

  const friendMode = mode === "friend";
  const view = friendMode ? table : session;
  const hand = view?.hand ?? null;
  const soundSource = friendMode ? "friend" : "ai";
  useUnlockTableAudio(Boolean(authSession));
  const soundLog = useTableSounds(Boolean(authSession) && playReady, soundSource, hand);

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
    if (!authSession) {
      setPlayReady(false);
      return;
    }
    let socket: WebSocket | null = null;
    let closed = false;
    setPlayReady(false);
    void Promise.all([getSession(), getTable()])
      .then(([nextSession, nextTable]) => {
        if (closed) return;
        setSession(nextSession);
        setTable(nextTable);
        if (nextTable) setMode("friend");
        setPlayReady(true);
      })
      .catch((err) => {
        if (!closed) {
          setError(err instanceof Error ? err.message : "Could not load your table");
          setPlayReady(true);
        }
      });
    void connectPlaySocket()
      .then((next) => {
        if (closed) {
          next.close();
          return;
        }
        socket = next;
        next.addEventListener("message", (event) => {
          try {
            const payload = JSON.parse(String(event.data)) as { type?: string; table?: TablePayload | null };
            if (payload.type === "table") {
              setTable(payload.table ?? null);
              if (payload.table) setMode("friend");
            }
          } catch {
            // Ignore malformed socket payloads and keep the last known table.
          }
        });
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

  const heroIndex = hand?.hero ?? 0;
  const villainIndex = heroIndex === 0 ? 1 : 0;
  const hero = hand?.players[heroIndex];
  const villain = hand?.players[villainIndex];
  const legal = hand?.legal;
  const heroTurn = friendMode
    ? Boolean(table && !table.paused && hand && hand.street !== "complete" && hand.toAct === hand.hero)
    : Boolean(session?.mode === "play" && hand && hand.street !== "complete" && hand.toAct === hand.hero);

  const slider = useMemo(() => {
    if (!legal) return { min: 0, max: 0 };
    return { min: legal.minTo, max: legal.maxTo };
  }, [legal]);

  function applyBetHint(nextHandState: SessionPayload["hand"] | TablePayload["hand"]) {
    if (!nextHandState?.legal) return;
    const open =
      nextHandState.street === "preflop" && nextHandState.currentBet <= 100
        ? 250
        : Math.max(nextHandState.legal.minTo, Math.round(nextHandState.pot / 2));
    setBetTo(Math.min(nextHandState.legal.maxTo, Math.max(nextHandState.legal.minTo, open)));
  }

  async function runSession(task: () => Promise<SessionPayload>) {
    setBusy(true);
    setError(null);
    try {
      const next = await task();
      setSession(next);
      applyBetHint(next.hand);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  async function runTable(task: () => Promise<TablePayload | null>) {
    setBusy(true);
    setError(null);
    try {
      const next = await task();
      setTable(next);
      applyBetHint(next?.hand ?? null);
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

  const villainName = friendMode
    ? table?.opponent.seated
      ? table.opponent.connected
        ? "Friend"
        : "Friend disconnected"
      : "Waiting for friend"
    : session?.mode === "demo"
      ? OPPONENTS.find((item) => item.id === session.demoOpponent)?.name
      : OPPONENTS.find((item) => item.id === session?.opponent)?.name ?? "Villain";

  return (
    <div className="app">
      <header>
        <div>
          <p className="eyebrow">Heads-up No-Limit Hold'em</p>
          <h1>GTO Coach</h1>
        </div>
        <div className="header-side">
          <p className="lede">
            Play 100 bb heads-up against the coach opponents or a signed-in friend. Hole cards stay private until
            showdown.
          </p>
          <div className="account">
            <span>{authSession.email}</span>
            <button
              type="button"
              onClick={() => {
                signOut();
                setAuthSession(null);
                setSession(null);
                setTable(null);
                setPlayReady(false);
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
          <select value={mode} onChange={(event) => setMode(event.target.value as PlayMode)}>
            <option value="play">Play a seat</option>
            <option value="demo">Watch GTO vs opponent</option>
            <option value="friend">Play a friend</option>
          </select>
        </label>
        {friendMode ? (
          <>
            <label className="check">
              <input type="checkbox" checked={hiddenCoach} onChange={(event) => setHiddenCoach(event.target.checked)} />
              Hide coach until the hand ends
            </label>
            {!table ? (
              <>
                <button disabled={busy} onClick={() => runTable(() => createTable({ hiddenCoach }))}>
                  Create table
                </button>
                <label>
                  Invite code
                  <input
                    type="text"
                    value={inviteInput}
                    maxLength={6}
                    autoCapitalize="characters"
                    onChange={(event) => setInviteInput(event.target.value.toUpperCase())}
                    placeholder="ABC123"
                  />
                </label>
                <button
                  disabled={busy || inviteInput.trim().length < 6}
                  onClick={() => runTable(() => joinTable({ code: inviteInput, hiddenCoach }))}
                >
                  Join table
                </button>
              </>
            ) : (
              <>
                <p className="invite">
                  Invite code <strong>{table.inviteCode}</strong>
                </p>
                <button disabled={busy} onClick={() => runTable(() => leaveTable())}>
                  Leave table
                </button>
              </>
            )}
          </>
        ) : (
          <>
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
                runSession(() =>
                  startSession({
                    opponent,
                    hiddenCoach,
                    mode: mode === "demo" ? "demo" : "play",
                    demoOpponent,
                  }),
                )
              }
            >
              {session ? "New session" : "Start session"}
            </button>
          </>
        )}
      </section>

      {error ? <p className="error">{error}</p> : null}
      <p className="sr-only" data-testid="table-sound-log" aria-live="polite">
        {soundLog.join(" ")}
      </p>
      {friendMode && table?.status === "waiting" ? (
        <p className="hint">Share the invite code with a signed-in friend. The hand starts when they join.</p>
      ) : null}
      {friendMode && table?.paused ? <p className="error">{table.pauseReason ?? "Table is paused"}</p> : null}
      {friendMode && table?.opponent.seated && !table.opponent.connected && !table.paused ? (
        <p className="hint">Your friend disconnected. Their seat is held for a short reconnect window.</p>
      ) : null}

      <main>
        <section className="table-wrap">
          <div className="table">
            <div className="seat villain">
              <div className="meta">
                <strong>{villainName}</strong>
                <span>{villain ? bb(villain.stack) : "100.0 bb"}</span>
              </div>
              <div className="hole">
                <CardView code={villain?.hole?.[0]} hidden={!villain?.hole} />
                <CardView code={villain?.hole?.[1]} hidden={!villain?.hole} />
              </div>
              {hand?.button === villainIndex ? <span className="button">BTN</span> : null}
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
                <strong>{session?.mode === "demo" && !friendMode ? "GTO" : "You"}</strong>
                <span>{hero ? bb(hero.stack) : "100.0 bb"}</span>
              </div>
              {hand?.button === heroIndex ? <span className="button">BTN</span> : null}
            </div>
          </div>

          {heroTurn && legal ? (
            <div className="actions">
              {legal.fold ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    friendMode
                      ? runTable(() => sendTableAction({ type: "fold" }))
                      : runSession(() => sendAction({ type: "fold" }))
                  }
                >
                  Fold
                </button>
              ) : null}
              {legal.check ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    friendMode
                      ? runTable(() => sendTableAction({ type: "check" }))
                      : runSession(() => sendAction({ type: "check" }))
                  }
                >
                  Check
                </button>
              ) : null}
              {legal.call ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    friendMode
                      ? runTable(() => sendTableAction({ type: "call" }))
                      : runSession(() => sendAction({ type: "call" }))
                  }
                >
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
                    onClick={() => {
                      const action = {
                        type: legal.raise ? "raise" : "bet",
                        amount: Math.min(Math.max(betTo, slider.min), slider.max),
                      };
                      return friendMode ? runTable(() => sendTableAction(action)) : runSession(() => sendAction(action));
                    }}
                  >
                    {legal.raise ? "Raise to" : "Bet"} {bb(Math.min(Math.max(betTo, slider.min), slider.max))}
                  </button>
                </>
              ) : null}
              {legal.allin ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    friendMode
                      ? runTable(() => sendTableAction({ type: "allin" }))
                      : runSession(() => sendAction({ type: "allin" }))
                  }
                >
                  All-in {bb(legal.allinTo)}
                </button>
              ) : null}
            </div>
          ) : null}

          {hand?.street === "complete" && !(friendMode && table?.paused) ? (
            <div className="actions">
              <button
                disabled={busy}
                onClick={() => (friendMode ? runTable(() => nextTableHand()) : runSession(() => nextHand()))}
              >
                Next hand
              </button>
              {view?.hiddenCoach ? (
                <button
                  disabled={busy}
                  onClick={() => (friendMode ? runTable(() => showTableReview()) : runSession(() => showReview()))}
                >
                  Show review
                </button>
              ) : null}
            </div>
          ) : null}

          {session?.mode === "demo" && !friendMode && hand?.street === "complete" ? (
            <p className="hint">Demo mode auto-plays the next hand after you click Next hand.</p>
          ) : null}
        </section>

        <aside>
          <section className="panel">
            <h2>Coach</h2>
            {friendMode && table && hand && hand.street !== "complete" && hand.toAct === hand.hero && !table.advice ? (
              <button disabled={busy} onClick={() => runTable(() => askTableCoach())}>
                Ask coach
              </button>
            ) : null}
            {view?.advice ? (
              <>
                <p className="source">{view.advice.source === "blueprint" ? "Trained solver mix" : "Fallback mix"}</p>
                <p>{view.advice.reason}</p>
                <ul className="mix">
                  {view.advice.mix.map((item) => (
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
                {friendMode
                  ? table
                    ? "Coach advice is optional and stays private to you."
                    : "Create or join a table to play a friend."
                  : view?.hiddenCoach
                    ? "Coach is hidden until the hand ends."
                    : hand?.street === "complete"
                      ? "Hand complete. Review the decisions below."
                      : "Start a session to see GTO advice."}
              </p>
            )}
            {view?.review?.length ? (
              <div className="review">
                <h3>This hand</h3>
                {view.review.map((grade, index) => (
                  <p key={index} className={grade.gtoMatch ? "ok" : "leak"}>
                    {grade.note}
                  </p>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel">
            <h2>{friendMode ? "Table" : "Session"}</h2>
            <dl>
              <div>
                <dt>Hands</dt>
                <dd>{view?.handsPlayed ?? 0}</dd>
              </div>
              <div>
                <dt>Net</dt>
                <dd>{(view?.heroNetBb ?? 0).toFixed(1)} bb</dd>
              </div>
              <div>
                <dt>bb/100</dt>
                <dd>{(view?.bbPer100 ?? 0).toFixed(1)}</dd>
              </div>
              <div>
                <dt>GTO match</dt>
                <dd>{((view?.gtoMatchRate ?? 0) * 100).toFixed(0)}%</dd>
              </div>
            </dl>
            {view?.leaks?.length ? (
              <p>Largest leaks: {view.leaks.map((leak) => `${leak.label} ×${leak.count}`).join(", ")}</p>
            ) : (
              <p>No graded leaks yet.</p>
            )}
            {view?.blueprint ? (
              <p className="hint">
                Blueprint: {view.blueprint.infosets} infosets from {view.blueprint.iterations} iterations.
              </p>
            ) : (
              <p className="hint">No blueprint loaded. Train locally and copy data/blueprint.json to the server.</p>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}
