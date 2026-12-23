# dotfiles

Personal zsh configuration for macOS with Oh My Zsh.

## Structure

```
.zprofile              # Homebrew bootstrap (runs at login, before .zshrc)
.zshrc                 # Oh My Zsh config + sources modular scripts
.zsh/
  prompt.zsh           # Prompt overrides (full relative path instead of dir name)
  environment.zsh      # LANG, EDITOR, PATH entries
  gnu-utils.zsh        # GNU coreutils/findutils/etc. PATH setup
  asdf.zsh             # asdf version manager + custom `which` extension
  aliases.zsh          # Custom shell aliases
  brew-check.zsh       # Daily Homebrew update check with upgrade prompt
  asdf-check.zsh       # Daily check for newer stable python/ruby versions
.ssh/
  config               # Include directive and global Host * defaults
  config.d/
    github             # SSH config for github.com (add work hosts locally, not here)
Brewfile               # Homebrew packages (GNU utils, git, asdf, pdm, fonts)
install.sh             # Bootstrap script for a fresh machine
update.sh              # Sync packages/tool versions after pulling new dotfile commits
macos.sh               # System customizations (called by install.sh and update.sh)
iterm2/
  jstroop.json         # iTerm2 profile (symlinked to ~/Library/.../DynamicProfiles/)
agents/                # Claude Code subagents (~/.claude/agents links to this folder, writable)
  code-reviewer.md
  documentation-writer.md
  javascript-engineer.md
  python-engineer.md
workflows/             # Claude Code user workflows (~/.claude/workflows links to this folder, writable)
  ticket-loop.js       # Engineer and documentation writer write, code-reviewer approves, one PR per ticket,
                       # into main or the feature branch named by the ticket's base
                       # (see "Ticket loop" below for how it chooses the engineer)
  merge_pr.sh          # Helper the lead runs after approval: zsh merge_pr.sh [--no-ci] [--base <branch> | --rebase] <repo> <pr> <dir>
                       # or, to merge main into a feature branch: zsh merge_pr.sh --update <feature-branch> <repo> <dir>
rules/                 # Claude Code rules for every project (~/.claude/rules links to this folder, writable)
  code-quality.md
  commits-and-tickets.md
  development-principles.md
  how-work-gets-done.md
  public-text.md
tests/                 # Tests for workflows/, install.sh and update.sh; not linked or deployed
  link_claude_dir.test.mjs
  merge_pr.test.mjs
  ticket-loop.test.mjs
  stand-ins/           # gh and sleep commands the merge script's tests run instead of the real ones
export.sh              # Export sensitive keys and secrets to an encrypted bundle
import.sh              # Import an encrypted bundle from export.sh
```

## Setup

### Fresh machine

1. Install Xcode Command Line Tools (provides `git`):
   ```sh
   xcode-select --install
   ```
2. Install Homebrew:
   ```sh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```
3. Install `gnupg` (needed to decrypt the export bundle):
   ```sh
   brew install gnupg
   ```
4. Clone via HTTPS (no SSH keys yet):
   ```sh
   git clone https://github.com/jpstroop/dotfiles.git ~/dotfiles
   ```
5. If moving from another machine, transfer the export bundle and run [`import.sh`](import.sh) to restore SSH keys, GPG keys, and secrets:
   ```sh
   ~/dotfiles/import.sh
   ```
6. Run [`install.sh`](install.sh):
   ```sh
   ~/dotfiles/install.sh
   exec zsh
   ```

[`install.sh`](install.sh) will:
1. Install Homebrew packages from the Brewfile
2. Install Oh My Zsh (if not already present)
3. Symlink `.zprofile`, `.zshrc`, and `.zsh/` into your home directory
4. Back up any existing files before overwriting
5. Install asdf plugins (python, ruby), generate `~/.tool-versions` with latest versions on first run, and install them (`~/.tool-versions` is a regular, machine-local file — not versioned or symlinked)
6. Symlink `.gitignore_global`, `.gitconfig`, and `.ssh/config`
7. Symlink `.ssh/config.d/github` and public keys
8. Symlink iTerm2 Dynamic Profile to `~/Library/Application Support/iTerm2/DynamicProfiles/`
9. Symlink `~/.claude/agents`, `~/.claude/workflows` and `~/.claude/rules` to the repo's `agents/`, `workflows/` and `rules/` (left writable). A folder already there that holds only links into the repo is replaced. Anything else is moved aside with a warning, to `~/.claude/agents.bak` for example, or `.bak.1`, `.bak.2` and so on if that is taken. A link to somewhere else is replaced with a warning that names its old target
10. Apply macOS customizations via [`macos.sh`](macos.sh)
11. Make deployed dotfiles read-only to prevent accidental edits (except the Claude Code agents, workflows and rules, which stay writable so edits through `~/.claude/...` land in `~/dotfiles`)

## What's customized

### GNU coreutils over BSD

GNU coreutils, findutils, grep, sed, tar, and others are more full-featured
than the BSD versions that ship with macOS. We nstall them via Homebrew and 
prepend them to `PATH` so they take precedence. `LS_COLORS` is set via 
`dircolors` for colored `ls` output.

### asdf version manager

Adds asdf shims to `PATH` and sets up completions. We also extend `asdf which` 
with an optional third argument to look up the executable path for a specific 
version:

This makes it possible to run scripts with a specific version of python without
messing around with `.tool-versions`, shims, paths, etc, e.g.:

```sh
$(asdf which python 3.14.3) -c "from sys import version_info as v; print(f'Hello from Python {v.major}.{v.minor}.{v.micro}')"
Hello from Python 3.14.3

$(asdf which python 3.11.14) -c "from sys import version_info as v; print(f'Hello from Python {v.major}.{v.minor}.{v.micro}')"
Hello from Python 3.11.14
```

#### asdf and `brew bundle`

[`environment.zsh`](.zsh/environment.zsh) sets `HOMEBREW_BUNDLE_DUMP_NO_GO` and
`HOMEBREW_BUNDLE_CLEANUP_NO_GO`. `brew bundle dump` / `cleanup` finds the asdf
`go` shim on your `PATH` but runs it with Homebrew's sanitized `PATH`, where
`asdf` isn't available, so it fails with `exec: asdf: not found` (exit 127). Go
is managed by asdf, so Go packages don't belong in the Brewfile anyway. npm is
not affected (bundle restores the full `PATH` for npm). If cargo or uv are ever
installed via asdf, the same fix may be needed (`..._NO_CARGO`, `..._NO_UV`).

### Daily automated checks

On shell startup, two checks run if it's been more than 24 hours since they last ran (each has its own stamp file in `~/.cache/`):

- **[`brew-check.zsh`](.zsh/brew-check.zsh)** — runs `brew update` and lists outdated packages with an interactive upgrade prompt
- **[`asdf-check.zsh`](.zsh/asdf-check.zsh)** — checks for newer stable python and ruby releases and prompts to update `~/.tool-versions` and install

### Manual sync (`update.sh`)

After pulling new commits, run [`update.sh`](update.sh) to sync everything:

- `brew bundle` — installs any packages added to the Brewfile
- SSH public key symlinks — picks up any new `.pub` files added to the repo
- Claude Code agent, workflow and rule symlinks — makes sure `~/.claude/agents`, `~/.claude/workflows` and `~/.claude/rules` link to the repo, the same way `install.sh` does (step 9 above). New, renamed and deleted files show up through these links without a rerun. They stay writable, so edits made through them land in the repo
- `asdf install` — installs any tool versions added to `~/.tool-versions` (always run from `$HOME`, so a project-local `.tool-versions` in the current directory is never used)

```sh
git -C ~/dotfiles pull
~/dotfiles/update.sh
```

### Prompt

Overrides the robbyrussell theme to show the full path relative to `$HOME`
(`%~`) instead of just the current directory name.

### Aliases

Overrides Oh My Zsh's `ls` alias to use GNU-compatible flags (`--color=auto`)
and show hidden files (`-a`).

### Ticket loop

[`ticket-loop.js`](workflows/ticket-loop.js) starts with a step, Choose, that picks the engineer and the command it checks its work with before each commit. It goes by what the ticket touches, the repo's own files and the `*-engineer.md` profiles in `~/.claude/agents`. The command is the repo's single full-check script, such as `npm run gates` or `pdm run gates`, or, without one, what its CI or README runs. It never includes slower suites that run separately, such as browser or integration tests, even when CI runs them. There is no default: if the ticket needs two languages' engineers, no profile fits or no check is found, the run stops before any code is written and says why.

To choose them yourself, set `engineer` and `gates` in the arguments, on a repo for all its tickets or on a ticket to override the repo's:

```js
{
  repos: [{
    repo: 'my-project',
    dir: '/path/to/my-project',
    engineer: 'python-engineer',
    gates: 'pdm run gates',
    tickets: [{ number: 25 }],
  }],
  scratch: '/path/to/scratch',
}
```

With both set, Choose is skipped. With one, it settles the other. Each result returns `engineer` and `gates`; pass them back with `pr`, `branch` and `history` to go on with the same pull request.

A `docsOnly` ticket skips Choose unless its review has findings on code. Its writer runs `gates` if set, otherwise the project's own full check if it has one.

## System customizations

[`macos.sh`](macos.sh) is run automatically by [`install.sh`](install.sh) and [`update.sh`](update.sh). Currently:

- Hides cluttering home directory folders from Finder (Music, Pictures, Public, Movies, Documents)
- Sets key repeat to maximum speed
- Always shows file extensions; disables extension change warning
- New Finder windows open to home directory
- Shows path bar in Finder; sets default view to list
- Disables recent apps in Dock
- Saves screenshots to `~/screenshots`; disables drop shadow
- Saves new documents to disk instead of iCloud
- Requires password immediately after screensaver
- Disables `.DS_Store` creation on network and USB volumes

To reverse the hidden folders:

```sh
chflags nohidden ~/Music
```

## Moving to a new machine

On the old machine, run [`export.sh`](export.sh) to create an encrypted bundle:

```sh
~/dotfiles/export.sh
```

It will prompt for an output path (defaults to `~/Desktop/dotfiles-export-<date>.tgz.gpg`)
and a passphrase. The bundle contains:

- SSH private keys
- Local `~/.ssh/config.d/` fragments (non-versioned ones like `work`)
- GPG private keys and owner trust
- `~/.secrets`

Transfer the bundle to the new machine (AirDrop, USB, etc.), then run
[`import.sh`](import.sh):

```sh
~/dotfiles/import.sh
```

It will prompt for the bundle path and passphrase, restore all files to the
correct locations with correct permissions, and add the SSH key to the agent.
Run [`install.sh`](install.sh) afterwards if it's a fresh machine.

## Development workflow

The deployed copy lives at `~/dotfiles`. Make changes in a separate working
copy (e.g. `~/workspace/dotfiles`), then push to GitHub and pull into the
deployed copy. The install script makes deployed files read-only, so accidental
edits are less likely. The exception is `agents/`, `workflows/` and `rules/`: they stay
writable, so edits made through `~/.claude/agents/`, `~/.claude/workflows/` or
`~/.claude/rules/` land in `~/dotfiles`; commit those from there.

Run the tests for `workflows/`, `install.sh` and `update.sh` from the repo root (Node 22.7 or later, no dependencies):

```sh
node --test
```

## Adding new scripts

Create a new `.zsh` file in the `.zsh/` directory and add a source line to `.zshrc`,
among the existing ones (before `unset _zsh_dir`):

```zsh
source "$_zsh_dir/my-new-config.zsh"
```

`_zsh_dir` is built from `${(%):-%x}`, the path of the file being read. Don't use
`$0` for this: in zsh startup files `$0` is the shell's own name (`zsh`, `-zsh` or
`/bin/zsh`), not the file's path. `:A` follows the `~/.zshrc` symlink into the repo,
so the path works however the shell was started and from any directory.

## SSH config / Key generation notes

`~/.ssh/config` uses the `Include` directive to load fragments from `~/.ssh/config.d/`.
Only `github` is versioned here. Machine-specific hosts go in additional files in
`~/.ssh/config.d/` and are never committed:

```sh
# Create a new fragment for work hosts (example)
cat > ~/.ssh/config.d/work << 'EOF'
Host bastion
    HostName bastion.example.com
    User jstroop
    IdentityFile ~/.ssh/id_ed25519
    ForwardAgent yes

Host dev
    HostName dev.example.com
    User jstroop
    ProxyJump bastion
EOF
```

Public keys (`.pub`) are versioned for reference. Private keys are never committed
and must be set up manually after running [`install.sh`](install.sh).

**On a new machine** (generate fresh keys, then register the public key with GitHub/servers):

```sh
ssh-keygen -t ed25519 -C "your@email.com"
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```

**On a replacement machine** (transfer keys from the old machine):

```sh
scp old-machine:~/.ssh/id_ed25519 ~/.ssh/
chmod 600 ~/.ssh/id_ed25519
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```

`--apple-use-keychain` stores the passphrase in macOS Keychain so you are not
prompted on every reboot.

**Never** add private keys or `known_hosts` to this repo. The root
`.gitignore` ignores everything in `.ssh/` except `config.d/github` and `*.pub` files.

## Secrets and private environment variables

`~/.secrets` is sourced at the end of `.zshrc` for private environment
variables. It lives outside this repo and is created empty (mode `600`)
by [`install.sh`](install.sh).

```sh
# ~/.secrets
export GITHUB_TOKEN='ghp_...'
export AWS_ACCESS_KEY_ID='...'
```

**Do not** add `~/.secrets` to the repo.

## License

[MIT](LICENSE)
