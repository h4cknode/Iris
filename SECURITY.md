# Security

## What Iris can do on your computer

Iris runs agents on a computer you control. Know this before you start it:

- **An agent runs commands.** With the `full-access` profile it reads and writes files and runs commands with
  the rights of the account Iris runs under, and asks nobody. The built-in assistant starts with it. Agents
  you create at the terminal start with `ask`, which waits for your yes before a command.
- **A profile is a guard, not a sandbox.** `ask` and `build` keep the built-in file tools inside the agent's
  folder. A command an agent is allowed to run is not confined by Iris.
- **What an agent reads can try to steer it.** A page, a file or a message may hold instructions. Give an
  agent only the tools and the access its work needs.
- **A model provider receives what Iris sends it:** the conversation, and what tools returned.
- **`iris remote on` answers your network.** Private addresses and a private VPN only, and nobody comes in
  without your yes at the computer. What travels is not encrypted by Iris: use it on a network you trust,
  or through a VPN that encrypts. A device you let in can do what you can, a new `full-access` agent included.
- **Secrets** you give an extension are kept in plain files in Iris's home (`~/.iris`), protected by the
  rights of your account and nothing else.

The limits known today are listed in [Known limitations](docs/limitations.md).

## Reporting a problem

Please do not open a public issue for a security problem. Use **Report a vulnerability** under the
**Security** tab of this repository, which reaches the maintainer in private. Say what you did, what
happened and which system you were on. Iris is kept by one person in their own time.
