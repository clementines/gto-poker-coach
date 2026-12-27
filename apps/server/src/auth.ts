import { CognitoJwtVerifier } from "aws-jwt-verify";
import type { NextFunction, Request, Response } from "express";
import type { IncomingMessage } from "node:http";

export interface AuthUser {
  sub: string;
  username?: string;
}

export interface CognitoConfig {
  userPoolId: string;
  clientId: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

let verifier: ReturnType<typeof CognitoJwtVerifier.create> | null = null;
let verifierKey = "";

export function missingCognitoConfig(): string[] {
  const missing: string[] = [];
  if (!process.env.COGNITO_USER_POOL_ID?.trim()) missing.push("COGNITO_USER_POOL_ID");
  if (!process.env.COGNITO_CLIENT_ID?.trim()) missing.push("COGNITO_CLIENT_ID");
  return missing;
}

export function readCognitoConfig(): CognitoConfig | null {
  const userPoolId = process.env.COGNITO_USER_POOL_ID?.trim();
  const clientId = process.env.COGNITO_CLIENT_ID?.trim();
  if (!userPoolId || !clientId) return null;
  return { userPoolId, clientId };
}

function getVerifier(): ReturnType<typeof CognitoJwtVerifier.create> | null {
  const config = readCognitoConfig();
  if (!config) return null;
  const key = `${config.userPoolId}:${config.clientId}`;
  if (!verifier || verifierKey !== key) {
    verifier = CognitoJwtVerifier.create({
      userPoolId: config.userPoolId,
      tokenUse: "access",
      clientId: config.clientId,
    });
    verifierKey = key;
  }
  return verifier;
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

export function extractSocketToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  const headerValue = Array.isArray(header) ? header[0] : header;
  const fromHeader = extractBearerToken(headerValue);
  if (fromHeader) return fromHeader;
  try {
    const url = new URL(req.url ?? "", "http://localhost");
    const fromQuery = url.searchParams.get("access_token")?.trim();
    return fromQuery ? fromQuery : null;
  } catch {
    return null;
  }
}

export async function verifyAccessToken(token: string): Promise<AuthUser> {
  const jwtVerifier = getVerifier();
  if (!jwtVerifier) {
    const error = new Error(`Cognito is not configured. Missing ${missingCognitoConfig().join(", ")}`);
    (error as Error & { status: number }).status = 503;
    throw error;
  }
  const payload = await jwtVerifier.verify(token);
  return {
    sub: payload.sub,
    username: typeof payload.username === "string" ? payload.username : undefined,
  };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req.header("authorization"));
  if (!token) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    req.user = await verifyAccessToken(token);
    next();
  } catch (error) {
    const status =
      typeof error === "object" && error !== null && "status" in error ? Number((error as { status: number }).status) : 401;
    if (status === 503 && error instanceof Error) {
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
