# Longhaul for Codex CLI

The status line shows context against the hard limit, the share of the weekly allowance used and today's share against the daily allowance. Codex supplies the live readings. A dash means the first request hasn't run. "Last reading" means the last local snapshot is still valid, and ≥ marks a day measured from the first available reading. A five-hour window never stands in for a week.

## Install

Tested with Codex CLI 0.180.0 and Node.js 24.22.1. Use Node.js 24.12 or later with native TypeScript support. No package install is needed.

From this checkout, pick a new directory outside the repository. In PowerShell, run

```powershell
$market = Join-Path $HOME ".codex/local-plugins/longhaul"
node codex/stage.mjs $market
codex plugin marketplace add $market
codex plugin add longhaul@longhaul
```

On macOS or Linux, run

```sh
market="$HOME/.codex/local-plugins/longhaul"
node codex/stage.mjs "$market"
codex plugin marketplace add "$market"
codex plugin add longhaul@longhaul
```

Use the same directory in all three commands. The staged copy excludes Git metadata and tests. Changes to a checkout leave the installed hooks alone.

Review the two Longhaul commands in `/hooks`. Both run `node` with the plugin's `codex/index.mjs hook`. One runs on `UserPromptSubmit`, the other on `SessionStart` after compaction. A change to the installed code can require a new review. To install the meter and reports without command hooks, add `--no-hooks` to the staging command.

In a new conversation, open `/statusline`, choose a provider and select **Longhaul**. The equivalent setting in `config.toml` goes under the existing `[tui]` table.

```toml
[tui]
status_line_provider = { server = "longhaul", tool = "meter" }
```

## Let Codex compact

Codex has separate thresholds for the end of a reply and for work in progress. For a usable window of 258,400 tokens, these top-level entries in `config.toml` give a first threshold of 152,456 tokens and a hard limit of 232,560. Put them before the first table. Keep any existing values you prefer.

```toml
model_post_turn_compact_threshold_percent = 59
model_auto_compact_token_limit = 232560
```

The first number is a whole percentage of the usable window. Round up from the soft limit. For other models, check the window in `status --json` inside the session and choose the hard limit to fit. Codex runs the end-of-turn check after a final reply with no queued input. It can compact after any such reply, including one partway through a task. It also checks the hard limit during long turns.

Longhaul uses the shared task and growth rules for checkpoints and the optional `ask` notice. The hooks never interrupt a turn, hold or resend the user's prompt, or replace a custom compaction prompt. On a new task the hook can suggest a checkpoint. Only Codex initiates automatic compaction. The two settings above stay in effect independently of the plugin. Remove them to restore Codex's defaults.

## Use it

In the Codex prompt, use `$longhaul:report` or ask for Longhaul health or MCP use. With the prompt hook enabled, plain `longhaul`, `longhaul health` and `longhaul mcp` select the matching tool. The shell commands run locally without a model request. The examples below use `longhaul` as shorthand for `node /path/to/longhaul/codex/index.mjs`.

| Shell command | Result |
| --- | --- |
| `longhaul` or `longhaul report` | Input, cached input, output, large sessions, worker starts and measured compactions in the last seven days |
| `longhaul health` | First request size, skill and instruction estimates, repeated lines and MCP announcements |
| `longhaul status --json` | Current thread's last measured input and guard decision when `CODEX_THREAD_ID` is set |
| `longhaul mcp` | Server calls by project over 21 days and saved rules |
| `longhaul run --dry-run` | The overrides the launcher would pass to Codex |
| `longhaul run` | Start Codex with folder rules and any missing native thresholds |

All four reports take `--json`. Cached input is part of input. The first request includes the first prompt. Health estimates text at four characters per token and excludes deferred tool schemas. Compaction sizes use the last nonzero input before a summary and the first one after it. A missing measurement stays pending. A rule match and a worker start are reported separately because the log doesn't say whether a suggestion caused a handoff.

## Options

Use a JSON object in `$CODEX_HOME/longhaul/settings.json`. The default Codex home is `~/.codex`. All settings are optional.

```json
{
  "guard_mode": "auto",
  "soft_limit": 150000,
  "hard_limit": 300000,
  "classifier_mode": "auto",
  "worker_model": "gpt-6-luna",
  "budget_mode": "auto",
  "health_mode": "auto",
  "trim_mode": "auto",
  "keep_skills": "superpowers:*",
  "mcp_mode": "off"
}
```

- In `auto`, the launcher caps the hard limit at 90% of the reference window. Explicit native settings take precedence. In `ask`, the meter suggests `/compact` at a checkpoint. In `off`, Longhaul skips the guard. Use `ask` or `off` without the two native overrides if you want to decide when to compact.
- The classifier uses the same English and Spanish rules as Claude Code. On GPT-6.3 Astra and GPT-6.2 Sol, it suggests a smaller worker for execution if delegation and model selection are already allowed. The main model reviews the result. `ask` requires confirmation, `off` skips the suggestion. An absolute `rules_file` can replace the built-in rules.
- Set `budget_mode` or `health_mode` to `off` to hide the gauges or the startup notice. The reports remain available.
- Codex doesn't expose Claude Code's full skill attachment. After a summary, Longhaul lists up to 12 recently opened or pinned skill names from observed reads. It never injects the skill contents. Use `trim_mode` set to `off` to skip this note.

## Limit servers by folder

```sh
longhaul mcp docs only site
longhaul mcp docs here
longhaul mcp mode on
longhaul run --dry-run
longhaul run
```

A folder name matches between separators, so `site` includes `site-redesign` and excludes `website`. A full path includes its children. `here` adds the current folder, `off` holds the server everywhere and `everywhere` removes the rule. Use `longhaul mcp mode off` to stop applying all rules.

Only `longhaul run` applies these rules. It passes per-launch overrides for servers declared in `[mcp_servers.name]` in the user's configuration. It never enables a server, edits another server's settings or changes a running session. Codex-owned tools and Longhaul are excluded.

## Verify or remove

Run `node --test codex/test/*.test.mjs` for the local suite. Run `node --test codex/test/cli.integration.mjs` for the Codex smoke test. It uses a temporary profile, a loopback provider and synthetic usage. On Windows the test expects the npm install of Codex CLI.

To remove the integration, select the default status line in `/statusline`, remove any native thresholds you added, then run `codex plugin remove longhaul@longhaul` and `codex plugin marketplace remove longhaul`. The staged files and settings remain on disk. See [Privacy](../PRIVACY.md) for what the adapter reads and keeps.
