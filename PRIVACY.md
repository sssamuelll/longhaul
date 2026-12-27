# Privacy

Longhaul runs locally and sends no telemetry. The host can include hook notes and requested reports in its own model requests.

## Codex CLI

The Codex plugin runs a local MCP server over standard input and output. It opens no network port. The status line receives a snapshot from Codex with the current thread, model, working directory, token counts and plan limits.

The adapter reads Codex's existing session logs under `$CODEX_HOME/sessions`. Reports use seven days of activity, or 21 for MCP calls. It checks prompt and command text in memory, counts repeated instructions, matches skill paths and reads usage events. It creates no copy of the transcripts. Large, incomplete or missing files can leave gaps in a report.

Reports include project names, server names, folder rules, observed worker models and aggregate counts. A report requested in chat goes to Codex. Running a report directly from the shell needs no model request. The optional hooks can add worker suggestions, checkpoint reminders and recently used skill names to a model request.

Settings and folder rules live in `$CODEX_HOME/longhaul/settings.json`. The launcher passes overrides to one Codex process. Status line selection, hook approvals, plugin registration and any native compaction thresholds live in Codex's own configuration.

## Claude Code

### What it reads

- **Your prompts**, as you send them, to match them against the classifier rules. The text is read in memory and never kept.
- **The prompt box**, once, right after the mod resends a prompt it held for a compaction, to clear the copy Claude Code put back there. It is cleared only if it still holds that same text.
- **The tool calls in your session**: for an edit, the file path; for a shell command, the command text, checked in memory for a commit or a test run and never kept; for a todo list, whether every item is done; for an MCP tool, the server's name, to count its calls.
- **Session usage that Claude Code reports**: context size, token counts, the weekly limit percentage and its reset time.
- **The context breakdown that Claude Code reports**: the MCP tools of each server, whether each one's schema is loaded and how many tokens a loaded one takes, the memory files it loaded and the number of skills. A tool whose schema is not loaded is counted by the length of its name.
- **The instructions MCP servers send to Claude**, as they pass, to count their length per server. The text is passed on unchanged and never kept.
- **The name of each MCP server Claude Code is about to connect, and the plugin it comes from**, when `mcp_mode` is `on`, to compare it with your rules.
- **The session's project folder**, and where that folder really is on disk, since one folder can have two spellings. The same lookup runs for a full path you type into a rule. It is one file-system lookup each time, and no file is opened.
- **Those memory files**, to count their lines and find long lines repeated across them. Their contents are not kept.
- **The skills Claude opens**, by name, to know which ones the current work uses.
- **The skills Claude Code attaches again after a compaction**, to find each skill's part of the text. The parts of skills not used since the previous compaction, and not named in `keep_skills`, are replaced by one line naming them; with `trim_mode` `off` the text is passed on unchanged. The text is never kept.
- **The rules file you name in `rules_file`**, if you set one.

### What it keeps

No files. Everything it keeps is in the storage Claude Code gives each plugin:

- One record per session: the project folder's full path, token counts and estimated costs, limit percentages over time, how many calls went to each MCP server, compactions (when, why, size before and after, how many skills were left out, their estimated size and how many were opened again), handoff outcomes with the rule ids that matched and the files the subagent touched, and the context estimate (paths, line counts, token estimates). Records older than 21 days are deleted.
- Your MCP rules: for each server, the folder names and paths in its rule (stored as real paths when the folder exists). A rule stays until you remove it.
- A few dates, so a heads-up shows at most once a day or once a week.
- While a session runs, the names of the skills used in it. They are not kept after it ends.

### What it runs

No programs.

### Deleting it

Claude Code keeps that storage in one file under `<CLAUDE_CONFIG_DIR or ~/.claude>/plugins/store/` whose name starts with `longhaul`. Delete it to clear everything. Uninstalling the plugin stops all reading and keeping.

Version 0.1 kept its records in `<CLAUDE_CONFIG_DIR or ~/.claude>/longhaul/`. Version 0.2 no longer reads that folder, so you can delete it.

## Contact

Questions go to the [issues](https://github.com/sssamuelll/longhaul/issues).
