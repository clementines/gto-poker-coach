import { getAccessToken } from "./auth";

export async function connectPlaySocket(): Promise<WebSocket> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error("Sign in required");
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${window.location.host}/ws?access_token=${encodeURIComponent(token)}`;
  return new WebSocket(url);
}
