/**
 * The provider refused the stored credential and nothing here can repair it:
 * the person has to reconnect. Carries a stable code so hosts can map it to
 * a message without parsing text, and never embeds the provider's response
 * body in its own message.
 */
export class ProviderCredentialRejectedError extends Error {
  readonly code = "provider_credential_rejected";
  readonly status = 401;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProviderCredentialRejectedError";
  }
}

export function isProviderCredentialRejected(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    (error as { code?: unknown }).code === "provider_credential_rejected";
}
