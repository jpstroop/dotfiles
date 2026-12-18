#!/usr/bin/env zsh
set -euo pipefail

DOTFILES_DIR="$HOME/dotfiles"

info() { printf ' \033[35m***\033[0m %s\n' "$1"; }
ok()   { printf ' \033[32m ✓ \033[0m %s\n' "$1"; }
warn() { printf ' \033[33m!!!\033[0m %s\n' "$1"; }

# Symlink every file in $DOTFILES_DIR/<kind>/ into ~/.claude/<kind>/, backing up regular files
# and removing links into $DOTFILES_DIR/<kind>/ whose file was renamed or deleted
link_claude_files() {
    local kind=$1 src target
    mkdir -p "$HOME/.claude/$kind"
    for target in "$HOME/.claude/$kind"/*(N@); do
        if [[ ! -e "$target" && "$(readlink "$target")" == "$DOTFILES_DIR/$kind/"* ]]; then
            rm "$target"
            warn "Removed stale link $kind/$(basename "$target")"
        fi
    done
    for src in "$DOTFILES_DIR/$kind"/*(N.); do
        target="$HOME/.claude/$kind/$(basename "$src")"
        if [[ -f "$target" && ! -L "$target" ]]; then
            mv "$target" "$target.bak"
            warn "Existing $kind/$(basename "$src") backed up to $target.bak"
        fi
        ln -sfn "$src" "$target"
    done
}

# 1. Sync Homebrew packages
info 'Syncing Homebrew packages...'
brew bundle --file="$DOTFILES_DIR/Brewfile"
ok 'Homebrew packages synced'

# 3. Sync SSH public key symlinks
info 'Syncing SSH public key symlinks...'
for pubkey in "$DOTFILES_DIR"/.ssh/*.pub; do
    ln -sfn "$pubkey" "$HOME/.ssh/$(basename "$pubkey")"
done
ok 'SSH public keys synced'

# 3b. Sync Claude Code agent, workflow and rule symlinks
info 'Syncing Claude Code agent, workflow and rule symlinks...'
link_claude_files agents
link_claude_files workflows
link_claude_files rules
ok 'Claude Code agents, workflows and rules synced'

# 4. Install any new asdf tool versions
info 'Syncing asdf tool versions from ~/.tool-versions...'
(cd "$HOME" && asdf install)
ok 'asdf tool versions synced'

# 5. Apply macOS customizations
"$DOTFILES_DIR/macos.sh"

echo ''
info 'Done! Run `exec zsh` to reload your shell.'
