/**
 * HTML rendered in the user's browser at the OAuth callback URL.
 * Kept inline (no template files) so the binary stays self-contained.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderPage(opts: { title: string; heading: string; message: string; details?: string }): string {
  const title = escapeHtml(opts.title);
  const heading = escapeHtml(opts.heading);
  const message = escapeHtml(opts.message);
  const details = opts.details ? escapeHtml(opts.details) : undefined;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    :root {
      --text: #fafafa;
      --text-dim: #a1a1aa;
      --page-bg: #09090b;
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html { color-scheme: dark; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      padding: 24px; background: var(--page-bg); color: var(--text);
      font-family: var(--font-sans); text-align: center;
    }
    main { width: 100%; max-width: 560px; display: flex; flex-direction: column; align-items: center; }
    .brand { margin-bottom: 24px; color: var(--text); font-size: 18px; font-weight: 650; }
    h1 { margin: 0 0 10px; font-size: 28px; line-height: 1.15; font-weight: 650; }
    p { margin: 0; line-height: 1.7; color: var(--text-dim); font-size: 15px; }
    .details {
      margin-top: 16px; font-family: var(--font-mono); font-size: 13px;
      color: var(--text-dim); white-space: pre-wrap; word-break: break-word;
    }
  </style>
</head>
<body>
  <main>
    <div class="brand">Iris</div>
    <h1>${heading}</h1>
    <p>${message}</p>
    ${details ? `<div class="details">${details}</div>` : ""}
  </main>
</body>
</html>`;
}

export function oauthSuccessHtml(message: string): string {
  return renderPage({ title: "Iris — authorization received", heading: "Authorization received", message });
}

export function oauthErrorHtml(message: string, details?: string): string {
  return renderPage({ title: "Iris — login failed", heading: "Authentication failed", message, details });
}
