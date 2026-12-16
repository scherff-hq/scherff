[Türkçe](../tr/install/agent.md)

# Agent

The agent runs on every machine that has coding agent sessions. It starts them in `tmux`, watches them and talks to the hub over an outbound WebSocket, so the machine needs no open port and can sit behind a home router. It needs the machine's own `tmux` and the Claude CLI, so it never runs in Docker.

| System  | Supported                                        |
| ------- | ------------------------------------------------ |
| macOS   | Yes, as a launchd agent                          |
| Linux   | Yes, as a systemd user service                   |
| Windows | No. Inside WSL2 it works when systemd is enabled |

For WSL2, add this to `/etc/wsl.conf`, then run `wsl --shutdown` from Windows and open the shell again:

```ini
[boot]
systemd=true
```

WSL2 stops the Linux distribution, and the agent with it, when no Windows terminal is open for a while (depending on your WSL version and settings) or when Windows sleeps. To keep it up, keep a terminal open or raise `vmIdleTimeout` in `%UserProfile%\.wslconfig`.

## Prerequisites

Run everything here as your normal user, not as root, unless a step says otherwise.

1. Packages. On Ubuntu or Debian: `sudo apt install -y git tmux unzip curl` (`unzip` is needed by the Bun installer). On macOS: `brew install tmux git`.
2. [Bun](https://bun.sh) 1.4 or newer: `curl -fsSL https://bun.sh/install | bash`. Open a new terminal afterwards so `bun` is on your path.
3. The Claude CLI: `curl -fsSL https://claude.ai/install.sh | bash` (see the [Claude Code setup page](https://code.claude.com/docs/en/setup)). The installer puts `claude` in `~/.local/bin`, the same folder as the `scherff` command, so add `~/.local/bin` to your `PATH` first (for example `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`, then open a new terminal).
4. Log in: `claude auth login`. On a server without a browser it prints a URL; open it on any device, sign in, and paste the code it shows back into the terminal.
5. Linux server only: so the agent keeps running after you log out, run this once as root (or with `sudo`), with your user name in place of `dev`: `loginctl enable-linger dev`. Then log in again by `ssh dev@host`; `systemctl --user` does not work in a shell entered with `su`.

## Memory and handoff

The machine follows the hub's Memory and handoff settings (Control in the panel); you do not configure memory on the machine. Once the settings are saved, the agent turns `~/.claude` into the shared memory repository and links your Claude and Gemini account folders to it. If you chose your own repository, the machine needs git access to it (an SSH key or a stored git token with write rights). See [../shared-memory.md](../shared-memory.md).

## One command

On the hub, create a machine token (see [hub-docker.md](hub-docker.md) or [hub-bare.md](hub-bare.md)). With Docker, in the Scherff folder on the server:

```sh
docker compose exec hub bun packages/core/bin/scherff-hub.ts machine add laptop
```

Without Docker, in the hub's clone:

```sh
bun packages/core/bin/scherff-hub.ts machine add laptop
```

You can also add a machine from the panel: Control → Add machine shows the token once. The command line above keeps working.

It prints one line, `<id> <token>`, separated by a space: the machine id (the name you gave, lower case) and the token. On the machine, run this. The installer asks for the token: paste it and press Enter. Nothing is shown while you paste:

```sh
curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://scherff.example.com/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" sh
```

The installer reads the token from the terminal, so it stays out of your shell history and out of the process list. For scripts, run `read -rs SCHERFF_TOKEN && export SCHERFF_TOKEN` first (or export it any other way); then the installer does not ask. `SCHERFF_MACHINE` is the machine id the hub printed (lower case, no spaces). `SCHERFF_NAME` sets the display name (it defaults to the id). `SCHERFF_FOLDER` is a folder sessions may use (sessions cannot start without at least one; add more later in `agent.json`), and `SCHERFF_REPOS` is the folder Add repo clones into (both absolute paths or `$HOME/...`; keep the double quotes around `"$HOME/code"` so your shell does not split or change it). `SCHERFF_REPOS` is optional; without it Add repo is unavailable until you set `reposDir` (see below). The installer creates `SCHERFF_FOLDER` and `SCHERFF_REPOS` if they do not exist and prints what it created. Without `SCHERFF_HUB_URL` and `SCHERFF_MACHINE` (or without a token, when there is no terminal to ask on) the script only prepares the machine and prints the pairing commands. From a clone it works the same: `./install.sh`, but then the service runs the code in that folder, so the checkout must stay where it is (use the one-liner above if you want a separate copy in `~/.scherff-src`). `./install.sh --dry-run` shows what it would do.

It puts the code in `~/.scherff-src`, `scherff` and `scherff-ls` commands in `~/.local/bin`, pairs the machine and installs a launchd agent (macOS) or systemd user service (Linux) called `scherff.agent`. Other settings: `SCHERFF_REPO`, `SCHERFF_REF` (branch or tag, default `main`), `SCHERFF_SRC`, `SCHERFF_BIN_DIR`.

## Step by step

Run the installer without `SCHERFF_HUB_URL`, `SCHERFF_MACHINE` and `SCHERFF_TOKEN` first (`curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | sh`); it prepares the machine and creates the `scherff` and `scherff-ls` commands. Then put the token in the environment (`read -rs SCHERFF_TOKEN && export SCHERFF_TOKEN`, paste it and press Enter; nothing is shown) and run:

```sh
~/.local/bin/scherff pair --hub wss://scherff.example.com/agent --machine laptop --folder "$HOME/code" --repos "$HOME/code"
~/.local/bin/scherff install agent
~/.local/bin/scherff status
```

`scherff status` checks the agent on this machine and its `hub connection:` line says whether the agent is connected to the hub (it can say `not connected` for a few seconds after a restart; run it again). To confirm on the hub side, look for the machine in the panel (Control, then the machine list), or run `scherff-hub.ts machine list` on the hub (see [hub-docker.md](hub-docker.md#pairing-a-machine)).

`scherff install agent --dry-run` prints the service file and commands without changing anything. `--label <name>` installs the service under another name, for a second agent on the same machine (that agent needs its own `SCHERFF_DIR` and `tmuxPrefix`, see [../configuration.md](../configuration.md#agent-agentjson)).

If `scherff` is not found, add `~/.local/bin` to your `PATH` or call `~/.local/bin/scherff`. The service log is `~/.scherff/service.log`; it is not rotated, so truncate it now and then. On Linux, a server needs `loginctl enable-linger` once, as described under Prerequisites.

The agent's settings live in `~/.scherff/agent.json` (or `$SCHERFF_DIR`). `scherff pair` writes the connection fields and the `--folder` and `--repos` you give it (run it again with another `--folder` to allow more folders); add accounts and providers as described in [../configuration.md](../configuration.md#agent-agentjson). After editing the file, restart the agent: `systemctl --user restart scherff.agent` (Linux) or `launchctl kickstart -k gui/$(id -u)/scherff.agent` (macOS).

The service remembers the `bun` found on your path when you installed it. After upgrading or moving Bun, run `scherff install agent` again.

## Upgrade

Run the one-liner again (or `./install.sh` in your clone). It updates the code in `~/.scherff-src` and, when the machine is already paired, restarts the service. Running sessions in `tmux` keep going. Upgrade the hub and the agents together.

## Remove

```sh
~/.scherff-src/install.sh --uninstall
```

If you installed from your own clone, run `./install.sh --uninstall` in that folder. This removes the service and the commands. `~/.scherff` (pairing, state) and the code folder stay until you delete them. To cut a machine off from the hub, also run `bun packages/core/bin/scherff-hub.ts machine revoke <id>` in the hub's folder on the hub (with Docker: `docker compose exec hub bun packages/core/bin/scherff-hub.ts machine revoke <id>`).
