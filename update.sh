#!/usr/bin/env zsh
set -euo pipefail

DOTFILES_DIR="$HOME/dotfiles"

info() { printf ' \033[35m***\033[0m %s\n' "$1"; }
ok()   { printf ' \033[32m ✓ \033[0m %s\n' "$1"; }
warn() { printf ' \033[33m!!!\033[0m %s\n' "$1"; }

# Symlink ~/.claude/<kind> to $DOTFILES_DIR/<kind>, replacing a folder that holds only links into
# $DOTFILES_DIR/<kind>/ and backing up anything else found there
link_claude_dir() {
    local kind=$1
    local src="$DOTFILES_DIR/$kind" target="$HOME/.claude/$kind" stray="" backup n=1
    if [[ -L "$target" ]]; then
        [[ "$(readlink "$target")" == "$src" ]] && return 0
        warn "Replaced ~/.claude/$kind, which linked to $(readlink "$target")"
        rm "$target"
    elif [[ -e "$target" ]]; then
        if [[ -d "$target" ]]; then
            stray=$(find "$target" -mindepth 1 -maxdepth 1 \
                \( ! -type l -o ! -lname "$src/*" \) -print -quit)
        else
            stray=$target
        fi
        if [[ -z "$stray" ]]; then
            rm -r "$target"
        else
            backup="$target.bak"
            while [[ -e "$backup" || -L "$backup" ]]; do
                backup="$target.bak.$n"
                n=$((n + 1))
            done
            mv "$target" "$backup"
            warn "Existing ~/.claude/$kind backed up to $backup"
        fi
    fi
    mkdir -p "$HOME/.claude"
    ln -s "$src" "$target"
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
link_claude_dir agents
link_claude_dir workflows
link_claude_dir rules
ok 'Claude Code agents, workflows and rules synced'

# 4. Install any new asdf tool versions
info 'Syncing asdf tool versions from ~/.tool-versions...'
(cd "$HOME" && asdf install)
ok 'asdf tool versions synced'

# 5. Apply macOS customizations
"$DOTFILES_DIR/macos.sh"

echo ''
info 'Done! Run `exec zsh` to reload your shell.'
