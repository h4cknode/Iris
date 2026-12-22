/**
 * Anthropic OAuth compatibility — authorization code + PKCE flow.
 *
 * Login uses a host-provided HTTPS callback when embedded in a web product, or
 * a loopback callback server on 127.0.0.1:53692 for the local CLI.
 *
 * Refresh hits the same token endpoint with grant_type=refresh_token.
 *
 * The full browser, manual and refresh flows stay together.
 * Credentials are returned as { refresh, access, expires } and persisted by
 * AuthStorage; this module never touches the disk.
 */
import { ProviderCredentialRejectedError } from "./errors.ts";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { generatePKCE } from "./pkce.ts";
import { oauthErrorHtml, oauthSuccessHtml } from "./oauth-page.ts";
import type { OAuthCredentials, OAuthLoginCallbacks, OAuthProviderInterface } from "./types.ts";

// Public Anthropic CLI OAuth client_id (the same value the Claude Code CLI
// presents). Not a secret — it identifies the public client to the OAuth server.
const DEFAULT_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const AUTHORIZE_URL = process.env.CLAUDE_CODE_AUTH ?? "https://claude.ai/oauth/authorize";
const TOKEN_URL = process.env.CLAUDE_CODE_TOKEN ?? "https://platform.claude.com/v1/oauth/token";
const CALLBACK_HOST = process.env.IRIS_CLAUDE_CALLBACK_HOST ?? "127.0.0.1";
const CALLBACK_PORT = 53692;
const CALLBACK_PATH = "/callback";
const REDIRECT_URI = `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;
const SCOPES =
  "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload";

type CallbackServer = {
  server: Server;
  redirectUri: string;
  cancel: () => void;
  waitForCode: () => Promise<{ code: string; state: string } | null>;
};

function extractAuthCode(input: string): { code?: string; state?: string } {
  const raw = input.trim();
  if (!raw) return {};

  // A full redirect URL carries the pair in its query string.
  let asUrl: URL | undefined;
  try {
    asUrl = new URL(raw);
  } catch {
    asUrl = undefined;
  }
  if (asUrl) {
    return {
      code: asUrl.searchParams.get("code") ?? undefined,
      state: asUrl.searchParams.get("state") ?? undefined,
    };
  }

  // Anthropic's manual paste is `code#state`.
  const hash = raw.indexOf("#");
  if (hash !== -1) {
    return { code: raw.slice(0, hash), state: raw.slice(hash + 1) };
  }
  // A bare `code=...&state=...` query.
  if (raw.includes("code=")) {
    const params = new URLSearchParams(raw);
    return {
      code: params.get("code") ?? undefined,
      state: params.get("state") ?? undefined,
    };
  }
  return { code: raw };
}

function startCallbackServer(expectedState: string): Promise<CallbackServer> {
  return new Promise((resolve, reject) => {
    let settle: ((v: { code: string; state: string } | null) => void) | undefined;
    const waiter = new Promise<{ code: string; state: string } | null>((res) => {
      let settled = false;
      settle = (v) => {
        if (settled) return;
        settled = true;
        res(v);
      };
    });

    const server = createServer((req, res) => {
      try {
        const url = new URL(req.url ?? "", "http://localhost");
        if (url.pathname !== CALLBACK_PATH) {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          res.end(oauthErrorHtml("Unknown callback route."));
          return;
        }
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const error = url.searchParams.get("error");
        if (error) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(oauthErrorHtml("Anthropic authentication did not complete.", error));
          return;
        }
        if (!code || !state || state !== expectedState) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end(oauthErrorHtml("Missing or mismatched OAuth parameters."));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(oauthSuccessHtml("Return to Iris to see whether sign-in finished."));
        settle?.({ code, state });
      } catch {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Internal error");
      }
    });

    server.on("error", reject);
    server.listen(CALLBACK_PORT, CALLBACK_HOST, () => {
      resolve({
        server,
        redirectUri: REDIRECT_URI,
        cancel: () => settle?.(null),
        waitForCode: () => waiter,
      });
    });
  });
}

async function postJson(url: string, body: Record<string, string | number>): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch((error) => {
    // Nobody answered: the sign-in is as good as before, and the program says so by its status.
    throw Object.assign(new Error(`Claude cannot be reached: ${(error as Error).message}`), { status: 503 });
  });
  const text = await res.text();
  if (!res.ok) {
    const action = res.status === 400 || res.status === 401 ? "Sign in again." : "Try again later.";
    throw Object.assign(new Error(`Claude authentication failed (HTTP ${res.status}). ${action}`),
      { status: res.status });
  }
  return text;
}

async function exchangeAuthorizationCode(
  code: string,
  state: string,
  verifier: string,
  redirectUri: string,
  clientId: string,
  clientSecret?: string,
): Promise<OAuthCredentials> {
  const request: Record<string, string | number> = {
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    state,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  };
  if (clientSecret) request.client_secret = clientSecret;
  const responseBody = await postJson(TOKEN_URL, request);
  const data = JSON.parse(responseBody) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return {
    refresh: data.refresh_token,
    access: data.access_token,
    // Refresh 5min early so we never present an expired token mid-stream.
    expires: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000,
    oauthClientId: clientId,
  };
}

export async function refreshAnthropicToken(
  refreshToken: string,
  clientId = DEFAULT_CLIENT_ID,
): Promise<OAuthCredentials> {
  // A pasted subscription token (claude setup-token) has no refresh token.
  // Sending an empty one only earns an opaque 400 "Invalid request format"
  // that hides the 401 which led here.
  if (!refreshToken) {
    throw new ProviderCredentialRejectedError(
      "This Anthropic credential has no refresh token and cannot be renewed. Reconnect the provider.",
    );
  }
  const request: Record<string, string | number> = {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: refreshToken,
  };
  const clientSecret = process.env.IRIS_CLAUDE_OAUTH_CLIENT_SECRET?.trim();
  if (clientSecret) request.client_secret = clientSecret;
  const responseBody = await postJson(TOKEN_URL, request);
  const data = JSON.parse(responseBody) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };
  return {
    refresh: data.refresh_token,
    access: data.access_token,
    expires: Date.now() + data.expires_in * 1000 - 5 * 60 * 1000,
    oauthClientId: clientId,
  };
}

export async function loginAnthropic(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
  const { verifier, challenge } = await generatePKCE();
  const hosted = callbacks.hostedCallback;
  const manualCallback = !hosted && (callbacks.method === "manual" || process.env.IRIS_CLAUDE_OAUTH_MANUAL === "1");
  const redirectUri = hosted?.redirectUri ?? REDIRECT_URI;
  const expectedState = hosted?.state ?? verifier;
  const clientId = hosted
    ? process.env.IRIS_CLAUDE_OAUTH_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID
    : DEFAULT_CLIENT_ID;
  const clientSecret = hosted
    ? process.env.IRIS_CLAUDE_OAUTH_CLIENT_SECRET?.trim() || undefined
    : undefined;
  let server: CallbackServer | undefined;
  if (!hosted && !manualCallback) {
    try {
      server = await startCallbackServer(expectedState);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  const abortCallback = () => server?.cancel();
  callbacks.signal?.addEventListener("abort", abortCallback, { once: true });

  try {
    const authParams = new URLSearchParams({
      code: "true",
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: expectedState,
    });
    let instructions: string;
    if (hosted) instructions = "Sign in with Claude. Iris will finish the connection automatically.";
    else if (manualCallback) {
      instructions = "Complete login in your browser, then copy the full localhost redirect URL and paste it back into Iris.";
    } else {
      instructions = "Complete login in your browser. If the browser is on another machine, paste the redirect URL when prompted.";
    }
    callbacks.onAuth?.({ url: `${AUTHORIZE_URL}?${authParams.toString()}`, instructions });

    let code: string | undefined;
    let state: string | undefined;

    // Prefer the local callback server. Fall back to manual paste only if the
    // user explicitly cancels or the prompt is wired.
    const hostedResponse = hosted ? await hosted.waitForResponse() : undefined;
    const prompt = callbacks.onManualCodeInput?.().then(input => {
      const parsed = extractAuthCode(input);
      if (!parsed.code || (parsed.state && parsed.state !== expectedState)) {
        throw new Error("Invalid authorization code or state");
      }
      return { code: parsed.code, state: parsed.state ?? expectedState };
    });
    const received = server ? await (prompt ? Promise.race([server.waitForCode(), prompt]) : server.waitForCode()) : null;
    if (callbacks.signal?.aborted) throw new Error("Login cancelled");
    if (hostedResponse) {
      if (hostedResponse.error) {
        throw new Error(hostedResponse.errorDescription?.slice(0, 300) || "Anthropic authentication was cancelled.");
      }
      if (hostedResponse.state !== expectedState) throw new Error("OAuth state mismatch");
      code = hostedResponse.code;
      state = hostedResponse.state;
    } else if (received?.code) {
      code = received.code;
      state = received.state;
    } else if (callbacks.onPrompt) {
      const input = await callbacks.onPrompt({
        message: "Paste the authorization code or full redirect URL:",
        placeholder: REDIRECT_URI,
      });
      const parsed = extractAuthCode(input);
      if (parsed.state && parsed.state !== expectedState) {
        throw new Error("OAuth state mismatch");
      }
      code = parsed.code;
      state = parsed.state ?? expectedState;
    }

    if (!code || !state) throw new Error("Missing authorization code");

    callbacks.onProgress?.("Exchanging authorization code for tokens...");
    return exchangeAuthorizationCode(code, state, verifier, redirectUri, clientId, clientSecret);
  } finally {
    callbacks.signal?.removeEventListener("abort", abortCallback);
    server?.server.close();
  }
}

export const anthropicOAuthProvider: OAuthProviderInterface = {
  id: "anthropic",
  name: "Anthropic (Claude Pro/Max)",
  usesCallbackServer: true,
  login: loginAnthropic,
  refreshToken: (cred) => refreshAnthropicToken(
    cred.refresh,
    typeof cred.oauthClientId === "string" ? cred.oauthClientId : DEFAULT_CLIENT_ID,
  ),
  getApiKey: (cred) => cred.access,
};
