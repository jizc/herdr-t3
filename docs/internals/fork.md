# What this fork adds

`git log upstream/main..main` lists every change. This is what the code doesn't show, by the part it belongs to. Read a part's entry before changing it, and when a rebase conflicts in it.

## Spaces and Inbox (`t3-spaces`, `t3-inbox`, `shared/project.js`)

- **A render has 50 ms**, then Herdr stops it with "could not be re-rendered … interrupted", and each `shared()` or `spaces()` read copies everything. So main checkouts are found once per draw (`drawOf`), and git runs after it.
- **git answers in about half a second on Windows.** `repos.js` keeps each place's last facts (`repos.known` in localStorage), shows them until git answers again, and looks at four local places side by side.
- **git is run directly for local Windows folders.** Upstream wraps it in `env LC_ALL=C`. Where `exec` finds no `env`, branches and worktree nesting disappear without an error.
- **Icons are written as base64 and decoded by a shell,** since `fs.writeFile` and `createHash` take text only.
- **Shared keys** are `t3.spaceTint` and `t3.customIcons`. `migrateKeys` moves their old names.

## Pull requests (`shared/pulls.js`)

- A branch's PR is the open one, else the latest closed or merged. Same-named branches in forks don't count.
- One `gh pr list --head` per machine, folder and branch every 5 minutes, or every minute while it has none, and the Inbox asks for one place at a time. A look that a mod reload stranded is given up after 30 s.

## Prompt cache on Inbox cards (`t3-inbox/prompt-cache.js`)

- Nothing polls. Claude Code's status line pipes through the home repo's `scripts/save-rate-limits.mjs`, which writes the label `claude.cache` on the session's own terminal, so it ends with the terminal.
- Cards that are Working show it too, since one that drains hints at a stuck sub-agent.

## `claude-usage`

- **Two sources, and the newer one shows.** The 5-hour and weekly numbers come with every answer, through the same script, in `~/.claude/cache/rate-limits.json`. The rest comes from `api.anthropic.com/api/oauth/usage`, which is undocumented: `limits` has the windows per model, and `weekly_scoped_shares` each model's part of the weekly limit.
- **The endpoint is asked once an hour,** and after a 429 not for 70 minutes, clicks included. Its Retry-After counts an hour from the last ask, a refused one too, and until then Claude Code's own usage reading fails as well.
- A bar is amber only when ahead of pace, and red from 90% whatever the pace.

## `my-worktree`

- Authors' pictures lie in `cache/my-worktree-avatars/` in the app home, where image paths resolve. Their fetch times are in the shared key `my-worktree.avatars`, as localStorage is per mod and props: each space would fetch them again.

## `assistant`

Solan, my work assistant: a Claude Code session in `D:\GitHub\jizc\assistant`. Its `docs/design.md` has the reasons. The name is only in what I read; folders, commands and labels say `assistant`.

- **`hc run` starts it without Herdr's labels,** so Spaces and Inbox leave it out. The label `assistant.day` is how the mod finds it, and says which day it belongs to.
- **Herdr takes a terminal's block out of the layout file when its program ends,** so `dock.js` writes one for each new session. `update.sh` knows that write isn't the person's.
- **The floating `assistant-keys` block does the work:** the tab bar, with the bell, is gone on Home.
- **Its own window is a second `herdr-app` on the same core** (`apart.js`), since Herdr's overlay windows can't leave the main one. Its home is `~/.config/herdr-app-assistant`: `update.sh` brings mods, theme and terminal keys each time, and settings only once. `window.cmd` raises either window and passes commands between them, and the shared key `assistant.apart` says where the assistant lives. One window docks it at a time, as a terminal has one size.
- **That window checks for no updates.** After a Herdr update it runs the old version until it is closed and opened again.
- **The plan's lines on the day's page are a format shared with the assistant's own `scripts/lib/plan.mjs`**, `### Archived` included. Change both.
- **Every three minutes the mod runs the assistant's `scripts/news.mjs --refresh`,** which keeps what GitHub says of my PRs in its `.state`.
- **Windows runs `assistant.morning` at every unlock,** through a scheduled task that the assistant's `scripts/morning.ps1` installs. The mod starts a session only when the day has none, and opens nothing.
- **Ask Solan** in a thread's menu types with `terminal.send_key`, in the window that shows the terminal: `hc send` always presses Enter, and `hc keys` first waits for 3 seconds without input. It waits while the session starts or has a question open, since keys would answer that.

## Layout and keys

- `pc-doctor` is mine too, but only in `~/.config/herdr-app/mods`. The layout has its button and panel.
- **Take none of upstream's `ctrl-alt-*` keys.** On Windows that is AltGr, and it would block typing @ { [ ].
- `t3-chrome` keeps upstream's dropped `inbox.svg` and `layout-list.svg` for the Inbox/Lists button.

## Trying a change on Windows

`scripts/demo/stage.sh` is for macOS. Here, run a second Herdr with everything of its own:

1. Copy the installed `mods`, `icons`, `keys.json` and `settings.json` to a temporary home, with `{ "layout": "herdr-t3", "frame.welcomed": "finished" }` in its `shared.json`. Run `update.sh` with `HERDR_APP_HOME` set to it.
2. Set your own `HC_SESSION` and the `XDG_*` folders, and unset every `HC_*` and `CLAUDE*` variable, or its sessions think they are yours.
3. Start `herdr-app.exe` minimized and without taking the keyboard: `(New-Object -ComObject WScript.Shell).Run(<exe>, 7, $false)`.
4. Drive it with `herdr-app do` and look with `herdr-app shot`, which draws a minimized window too. Clicks and drags work the same way: post `WM_LBUTTONDOWN`, `WM_MOUSEMOVE` and `WM_LBUTTONUP` to its window.
5. Stop its `herdr-core.exe serve` by process id and delete the folder.
