import { getAccessToken } from "./auth";

export type OpponentId = "recreational" | "amateur" | "tag" | "gto" | "exploiter";

export interface LegalActions {
  fold: boolean;
  check: boolean;
  call: boolean;
  callAmount: number;
  bet: boolean;
  raise: boolean;
  minTo: number;
  maxTo: number;
  allin: boolean;
  allinTo: number;
}

export interface PublicPlayer {
  stack: number;
  bet: number;
  contributed: number;
  hole: [string, string] | null;
  folded: boolean;
  allIn: boolean;
}

export interface SessionPayload {
  opponent: OpponentId;
  demoOpponent: OpponentId;
  hiddenCoach: boolean;
  mode: "play" | "demo";
  stacks: [number, number];
  handsPlayed: number;
  heroNetBb: number;
  bbPer100: number;
  gtoMatchRate: number;
  leaks: Array<{ label: string; count: number }>;
  blueprint: { iterations: number; infosets: number; trainedAt: string } | null;
  hand: {
    handId: number;
    button: 0 | 1;
    street: string;
    board: string[];
    players: [PublicPlayer, PublicPlayer];
    pot: number;
    toAct: 0 | 1;
    currentBet: number;
    legal: LegalActions | null;
    log: Array<{ player: 0 | 1; street: string; action: { type: string; amount?: number }; potAfter: number }>;
    result: { winners: Array<0 | 1>; payouts: [number, number]; showdown: boolean; reason: string } | null;
    hero: 0 | 1;
  } | null;
  advice: {
    hand: string;
    mix: Array<{ code: string; label: string; frequency: number; ev: number | null }>;
    recommended: string;
    equity: number | null;
    potOdds: number | null;
    reason: string;
    source: "blueprint" | "heuristic";
  } | null;
  grades: Array<{
    mapped: string;
    frequency: number;
    gtoMatch: boolean;
    evLoss: number | null;
    note: string;
  }>;
  review: Array<{
    mapped: string;
    frequency: number;
    gtoMatch: boolean;
    evLoss: number | null;
    note: string;
  }>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error("Sign in required");
  }
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(path, {
    ...init,
    headers,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error ?? "Request failed");
  }
  return data as T;
}

export function getSession(): Promise<SessionPayload | null> {
  return request<SessionPayload | null>("/api/session");
}

export function startSession(body: {
  opponent: OpponentId;
  hiddenCoach: boolean;
  mode: "play" | "demo";
  demoOpponent: OpponentId;
}): Promise<SessionPayload> {
  return request<SessionPayload>("/api/session/start", { method: "POST", body: JSON.stringify(body) });
}

export function sendAction(action: { type: string; amount?: number }): Promise<SessionPayload> {
  return request<SessionPayload>("/api/action", { method: "POST", body: JSON.stringify(action) });
}

export function nextHand(): Promise<SessionPayload> {
  return request<SessionPayload>("/api/hand/next", { method: "POST" });
}

export function showReview(): Promise<SessionPayload> {
  return request<SessionPayload>("/api/review/show", { method: "POST" });
}

export interface TablePayload {
  kind: "pvp";
  inviteCode: string;
  status: "waiting" | "playing" | "paused";
  paused: boolean;
  pauseReason: string | null;
  reconnectWindowMs: number;
  seat: 0 | 1;
  hiddenCoach: boolean;
  you: { connected: boolean };
  opponent: { seated: boolean; connected: boolean };
  stacks: [number, number];
  handsPlayed: number;
  heroNetBb: number;
  bbPer100: number;
  gtoMatchRate: number;
  leaks: Array<{ label: string; count: number }>;
  blueprint: { iterations: number; infosets: number; trainedAt: string } | null;
  hand: SessionPayload["hand"];
  advice: SessionPayload["advice"];
  grades: SessionPayload["grades"];
  review: SessionPayload["review"];
}

export function getTable(): Promise<TablePayload | null> {
  return request<TablePayload | null>("/api/table");
}

export function createTable(body: { hiddenCoach: boolean }): Promise<TablePayload> {
  return request<TablePayload>("/api/table/create", { method: "POST", body: JSON.stringify(body) });
}

export function joinTable(body: { code: string; hiddenCoach: boolean }): Promise<TablePayload> {
  return request<TablePayload>("/api/table/join", { method: "POST", body: JSON.stringify(body) });
}

export function sendTableAction(action: { type: string; amount?: number }): Promise<TablePayload> {
  return request<TablePayload>("/api/table/action", { method: "POST", body: JSON.stringify(action) });
}

export function nextTableHand(): Promise<TablePayload> {
  return request<TablePayload>("/api/table/hand/next", { method: "POST" });
}

export function askTableCoach(): Promise<TablePayload> {
  return request<TablePayload>("/api/table/coach", { method: "POST" });
}

export function showTableReview(): Promise<TablePayload> {
  return request<TablePayload>("/api/table/review/show", { method: "POST" });
}

export function leaveTable(): Promise<null> {
  return request<null>("/api/table/leave", { method: "POST" });
}
