# Set up Iris from source

Install Git and [Bun](https://bun.sh), then clone the repository and enter the `Iris` directory.
Use a regular user account, not an administrator shell. Review [security](../SECURITY.md) first.

## New installation

Run `bun setup.ts` in an interactive terminal. This checkout script uses Bun on all platforms;
it has been tried on macOS, not yet on Windows or Linux. It installs the locked dependencies in
this checkout, not a global command. It refuses an existing home, even an empty directory.
To try a separate installation, point `IRIS_HOME` at a new folder under an existing parent.
Keep that variable set in every terminal you use with that installation.

1. Choose **Ask first** unless you specifically want broader access. It asks before workspace writes
   and shell commands. **Build** allows workspace writes. **Full access** allows commands and file
   access with your account's rights. An approved shell command is not confined to the workspace.
2. Choose **Later** to try setup without a provider. Otherwise follow the sign-in or key prompts.
   For a [local server](extensions.md#your-own-model), have its `/v1` URL, model ID and token limit ready.
   Some provider settings can start the keeper. Never paste secrets into chat or command arguments.
3. Run `bun run iris profile iris` to verify your choice, then `bun run iris models`.
   Open `bun run iris`, select the assistant and use `/model`. For a first task with a separate
   agent, try the [two-minute release check](../README.md#try-it).

**If interrupted:** the CLI initially creates `iris` with `full-access`. The script applies your choice
before provider setup, but creation and changing permissions are separate operations. If the home exists,
run `bun run iris profile iris ask` before continuing manually. Do not delete the directory to retry.

## Manual setup

```sh
bun install --frozen-lockfile
bun run iris --help
bun run iris profile iris ask
```

Help works without an account. The last command sets the built-in assistant to ask before commands.
For the first conversation, choose **one** way to connect a model:

| Provider | Run from the checkout |
| --- | --- |
| Claude plan | `bun run iris login claude-code` |
| ChatGPT plan | `bun run iris login chatgpt` |
| Anthropic API key | `bun run iris set anthropic ANTHROPIC_API_KEY` |
| OpenRouter API key | `bun run iris set openrouter OPENROUTER_API_KEY` |
| Local model | Follow [Your own model](extensions.md#your-own-model) |

Enter API keys at the hidden prompt. To check which providers are ready, run `bun run iris models`.

```sh
bun run iris
```

This opens the terminal interface. Choose **Settings → Model** or type `/model` in chat to select
an available model from the provider you connected. For OpenRouter, type to search, press **Tab** to
filter for free models, then **Enter** to select one for the next run.

Below, `iris` is shorthand for `bun run iris` from this checkout. Run `iris help <command>` for details.

## Existing installation and diagnosis

Run `bun install --frozen-lockfile` if dependencies are missing. From the checkout:

```sh
bun --version
bun run iris --help
bun run iris status
bun run iris profile iris
bun run iris models
bun run iris extensions
```

- Help needs neither a model nor a home. Other commands can initialize a missing home: check the path first.
- If the assistant has a different name, use `bun run iris agents` to find it and substitute its name.
- Missing provider? See [connection commands](#manual-setup). If your local server answers
  but tools fail, check its model supports tool calls and its configured context matches the server.
- Missed a reminder? Check `bun run iris timers iris`, keeper status and whether the computer slept.
  Look at the run in [Observer](../README.md#watch-what-the-agents-do). Do not post private logs.

## Update a clean checkout

Review upstream changes first. Stop any minder and the keeper before backing up the entire Iris home
privately, including credentials. Note `git rev-parse HEAD`. If `git status --short` prints anything,
stop and preserve your changes first. For a branch tracking a trusted upstream:

```sh
bun run iris down
git pull --ff-only && bun install --frozen-lockfile
bun run typecheck
```

Use a shell supporting `&&` or run each command separately, stopping on error. Do not restart if a check
fails. Keep the matching code and data backup together; downgrading the code alone may not be safe.

## Remove the checkout

Turn off login startup if configured, quit any minder, stop Observer (`bun run iris observer off`)
and run `bun run iris down`. Revoke provider sessions and keys you no longer need. The checkout and
Iris home are separate. Archive your work before removing either. The home contains credentials,
conversations, agent workspaces and memory. Removing the checkout does not erase them. Do not delete
external workspaces. This script installs no global wrapper or system service.
