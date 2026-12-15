/** OAuth types used by the Claude Code extension. */

export type OAuthCredentials = {
  /** Refresh token used to mint new access tokens. */
  refresh: string;
  /** Current access token / bearer used against the provider's API. */
  access: string;
  /** Absolute epoch ms when the access token expires. We refresh 5min early. */
  expires: number;
  /** Provider-specific extra fields (e.g. accountId for Codex). */
  [key: string]: unknown;
};

export type OAuthProviderId = "anthropic" | "codex" | "copilot" | "deepseek" | "ollama" | "openrouter" | "anthropic-api" | "openai" | "jev";

export type OAuthAuthInfo = {
  url: string;
  instructions?: string;
};

export type OAuthDeviceCodeInfo = {
  userCode: string;
  verificationUri: string;
  intervalSeconds?: number;
  expiresInSeconds?: number;
};

export type OAuthPrompt = {
  message: string;
  placeholder?: string;
  allowEmpty?: boolean;
};

export type OAuthAuthorizationResponse = {
  code?: string;
  state: string;
  error?: string;
  errorDescription?: string;
};

/**
 * HTTPS callback owned by a host. The host validates and relays the response
 * without exposing the authorization code to the browser application.
 */
export type OAuthHostedCallback = {
  redirectUri: string;
  state: string;
  waitForResponse(): Promise<OAuthAuthorizationResponse>;
};

/**
 * Callbacks the OAuth flow uses to talk to the host UI (TUI / CLI).
 * The host is responsible for displaying URLs, prompting input, etc.
 */
export interface OAuthLoginCallbacks {
  /** Explicit transport; never inferred from whether a callback happens to arrive. */
  method?: "browser" | "device_code" | "manual";
  /** Browser-callback flow: tell the user where to open. */
  onAuth?: (info: OAuthAuthInfo) => void;
  /** Device-code flow: show the user_code + verification URI. */
  onDeviceCode?: (info: OAuthDeviceCodeInfo) => void;
  /** Ask the user to type something (paste a code, e.g.). */
  onPrompt?: (prompt: OAuthPrompt) => Promise<string>;
  /** Progress text rendered in-place. */
  onProgress?: (message: string) => void;
  /** Headless-browser fallback: user manually pastes the redirect URL. */
  onManualCodeInput?: () => Promise<string>;
  /** Optional server-hosted HTTPS callback for web and mobile clients. */
  hostedCallback?: OAuthHostedCallback;
  /** Abort the whole flow (servers shut down, polls stop). */
  signal?: AbortSignal;
}

export interface OAuthProviderInterface {
  readonly id: OAuthProviderId;
  readonly name: string;
  /** True when login spins up a local http callback server. */
  readonly usesCallbackServer?: boolean;

  /** Run interactive login → returns credentials to persist. */
  login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials>;

  /** Trade the refresh token for a new access token. Implementations own IO until it settles. */
  refreshToken(credentials: OAuthCredentials, options?: { signal?: AbortSignal }): Promise<OAuthCredentials>;

  /** Convert stored credentials to the bearer token sent on the wire. */
  getApiKey(credentials: OAuthCredentials): string;
}
