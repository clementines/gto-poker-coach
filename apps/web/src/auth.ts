const STORAGE_KEY = "gto.cognito.session";

export interface CognitoSession {
  email: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

interface CognitoAuthResult {
  AccessToken?: string;
  RefreshToken?: string;
  ExpiresIn?: number;
}

interface CognitoResponse {
  AuthenticationResult?: CognitoAuthResult;
  ChallengeName?: string;
  UserConfirmed?: boolean;
  message?: string;
  __type?: string;
}

export function missingCognitoConfig(): string[] {
  const missing: string[] = [];
  if (!import.meta.env.VITE_COGNITO_REGION?.trim()) missing.push("VITE_COGNITO_REGION");
  if (!import.meta.env.VITE_COGNITO_USER_POOL_ID?.trim()) missing.push("VITE_COGNITO_USER_POOL_ID");
  if (!import.meta.env.VITE_COGNITO_CLIENT_ID?.trim()) missing.push("VITE_COGNITO_CLIENT_ID");
  return missing;
}

function cognitoConfig(): { region: string; clientId: string } {
  const missing = missingCognitoConfig();
  if (missing.length) {
    throw new Error(`Cognito is not configured. Missing ${missing.join(", ")}`);
  }
  return {
    region: import.meta.env.VITE_COGNITO_REGION?.trim() ?? "",
    clientId: import.meta.env.VITE_COGNITO_CLIENT_ID?.trim() ?? "",
  };
}

function readStoredSession(): CognitoSession | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CognitoSession;
    if (!parsed.email || !parsed.accessToken || !parsed.refreshToken || !parsed.expiresAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSession(session: CognitoSession | null): void {
  if (!session) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

function sessionFromResult(email: string, result: CognitoAuthResult, refreshToken?: string): CognitoSession {
  if (!result.AccessToken) {
    throw new Error("Cognito did not return an access token");
  }
  const nextRefresh = result.RefreshToken ?? refreshToken;
  if (!nextRefresh) {
    throw new Error("Cognito did not return a refresh token");
  }
  return {
    email,
    accessToken: result.AccessToken,
    refreshToken: nextRefresh,
    expiresAt: Date.now() + Math.max(30, result.ExpiresIn ?? 3600) * 1000,
  };
}

async function cognito(action: string, payload: Record<string, unknown>): Promise<CognitoResponse> {
  const { region } = cognitoConfig();
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityProviderService.${action}`,
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as CognitoResponse;
  if (!response.ok) {
    const type = data.__type?.split("#").pop();
    throw new Error(data.message ?? type ?? `${action} failed`);
  }
  return data;
}

export function currentSession(): CognitoSession | null {
  return readStoredSession();
}

export async function signUp(email: string, password: string): Promise<{ confirmed: boolean }> {
  const { clientId } = cognitoConfig();
  const data = await cognito("SignUp", {
    ClientId: clientId,
    Username: email,
    Password: password,
    UserAttributes: [{ Name: "email", Value: email }],
  });
  return { confirmed: Boolean(data.UserConfirmed) };
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  const { clientId } = cognitoConfig();
  await cognito("ConfirmSignUp", {
    ClientId: clientId,
    Username: email,
    ConfirmationCode: code,
  });
}

export async function resendConfirmation(email: string): Promise<void> {
  const { clientId } = cognitoConfig();
  await cognito("ResendConfirmationCode", {
    ClientId: clientId,
    Username: email,
  });
}

export async function signIn(email: string, password: string): Promise<CognitoSession> {
  const { clientId } = cognitoConfig();
  const data = await cognito("InitiateAuth", {
    ClientId: clientId,
    AuthFlow: "USER_PASSWORD_AUTH",
    AuthParameters: {
      USERNAME: email,
      PASSWORD: password,
    },
  });
  if (data.ChallengeName) {
    throw new Error(`Cognito returned an unsupported challenge: ${data.ChallengeName}`);
  }
  const session = sessionFromResult(email, data.AuthenticationResult ?? {});
  writeSession(session);
  return session;
}

async function refreshSession(session: CognitoSession): Promise<CognitoSession> {
  const { clientId } = cognitoConfig();
  const data = await cognito("InitiateAuth", {
    ClientId: clientId,
    AuthFlow: "REFRESH_TOKEN_AUTH",
    AuthParameters: {
      REFRESH_TOKEN: session.refreshToken,
    },
  });
  const next = sessionFromResult(session.email, data.AuthenticationResult ?? {}, session.refreshToken);
  writeSession(next);
  return next;
}

export async function restoreSession(): Promise<CognitoSession | null> {
  const stored = readStoredSession();
  if (!stored) return null;
  if (missingCognitoConfig().length) {
    writeSession(null);
    return null;
  }
  try {
    if (stored.expiresAt - Date.now() > 60_000) return stored;
    return await refreshSession(stored);
  } catch {
    writeSession(null);
    return null;
  }
}

export async function getAccessToken(): Promise<string | null> {
  const stored = readStoredSession();
  if (!stored) return null;
  if (stored.expiresAt - Date.now() > 60_000) return stored.accessToken;
  try {
    const next = await refreshSession(stored);
    return next.accessToken;
  } catch {
    writeSession(null);
    return null;
  }
}

export function signOut(): void {
  writeSession(null);
}
