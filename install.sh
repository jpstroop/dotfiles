#!/bin/bash
set -euo pipefail

DOTFILES_DIR="$HOME/dotfiles"

info() { printf ' \033[35m***\033[0m %s\n' "$1"; }
warn() { printf ' \033[33m!!!\033[0m %s\n' "$1"; }
ok()   { printf ' \033[32m ✓ \033[0m %s\n' "$1"; }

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

# Verify we're running from the right place
if [[ ! -f "$DOTFILES_DIR/install.sh" ]]; then
    warn "Expected dotfiles repo at $DOTFILES_DIR"
    warn "Clone the repo there first: git clone <repo-url> $DOTFILES_DIR"
    exit 1
fi

# 1. Check for Xcode Command Line Tools
info 'Checking for Xcode Command Line Tools...'
if xcode-select -p &>/dev/null; then
    ok 'Xcode Command Line Tools found'
else
    info 'Installing Xcode Command Line Tools (follow the dialog)...'
    xcode-select --install
    warn 'Waiting for installation to complete. Re-run this script when done.'
    exit 0
fi

# 2. Check for Homebrew
info 'Checking for Homebrew...'
if ! command -v brew &>/dev/null; then
    warn 'Homebrew is not installed.'
    warn 'Install it first: https://brew.sh'
    exit 1
fi
ok 'Homebrew found'

# 3. Install Homebrew packages
info 'Installing Homebrew packages from Brewfile...'
brew bundle --file="$DOTFILES_DIR/Brewfile"
ok 'Homebrew packages installed'

# 4. Install Oh My Zsh
info 'Checking for Oh My Zsh...'
if [[ -d "$HOME/.oh-my-zsh" ]]; then
    ok 'Oh My Zsh already installed'
else
    info 'Installing Oh My Zsh...'
    # RUNZSH=no  — don't launch zsh after install
    # KEEP_ZSHRC=yes — don't overwrite .zshrc (we'll symlink ours)
    RUNZSH=no KEEP_ZSHRC=yes sh -c \
        "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)"
    ok 'Oh My Zsh installed'
fi

# 5. Symlink .zprofile
info 'Symlinking .zprofile...'
if [[ -f "$HOME/.zprofile" && ! -L "$HOME/.zprofile" ]]; then
    mv "$HOME/.zprofile" "$HOME/.zprofile.bak"
    warn "Existing .zprofile backed up to ~/.zprofile.bak"
fi
ln -sfn "$DOTFILES_DIR/.zprofile" "$HOME/.zprofile"
ok '.zprofile symlinked'

# 6. Symlink .zshrc
info 'Symlinking .zshrc...'
if [[ -f "$HOME/.zshrc" && ! -L "$HOME/.zshrc" ]]; then
    mv "$HOME/.zshrc" "$HOME/.zshrc.bak"
    warn "Existing .zshrc backed up to ~/.zshrc.bak"
fi
ln -sfn "$DOTFILES_DIR/.zshrc" "$HOME/.zshrc"
ok '.zshrc symlinked'

# 7. Symlink .zsh/ directory
info 'Symlinking .zsh/ directory...'
if [[ -d "$HOME/.zsh" && ! -L "$HOME/.zsh" ]]; then
    mv "$HOME/.zsh" "$HOME/.zsh.bak"
    warn "Existing .zsh/ backed up to ~/.zsh.bak"
fi
ln -sfn "$DOTFILES_DIR/.zsh" "$HOME/.zsh"
ok '.zsh/ symlinked'

# 8. Install asdf plugins
for plugin in python ruby; do
    if asdf plugin list 2>/dev/null | grep -q "$plugin"; then
        ok "asdf $plugin plugin already installed"
    else
        info "Installing asdf $plugin plugin..."
        asdf plugin add "$plugin"
        ok "asdf $plugin plugin installed"
    fi
done

# 9. Generate ~/.tool-versions if it doesn't exist
TOOL_VERSIONS="$HOME/.tool-versions"
if [[ -f "$TOOL_VERSIONS" ]]; then
    ok '~/.tool-versions already exists'
else
    info 'Resolving latest tool versions...'
    for plugin in python ruby; do
        version=$(asdf latest "$plugin")
        # Avoid free-threaded Python builds (versions ending in "t") --
        # most tooling doesn't support the no-GIL builds yet
        if [[ "$version" == *t ]]; then
            version=$(asdf list all "$plugin" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | tail -1)
        fi
        echo "$plugin $version" >> "$TOOL_VERSIONS"
        ok "$plugin $version"
    done
fi

# 10. Install tool versions from ~/.tool-versions
info 'Installing asdf tool versions (this may take a few minutes)...'
(cd "$HOME" && asdf install)
ok 'Tool versions installed'

# 11. Ensure ~/.cache exists (used by brew-check.zsh)
mkdir -p "$HOME/.cache"

# 12. Create ~/.secrets if it doesn't exist
if [[ ! -f "$HOME/.secrets" ]]; then
    touch "$HOME/.secrets"
    chmod 600 "$HOME/.secrets"
    ok 'Created ~/.secrets (add private environment variables here)'
else
    ok '~/.secrets already exists'
fi

# 13. Symlink .gitignore_global
info 'Symlinking .gitignore_global...'
if [[ -f "$HOME/.gitignore" && ! -L "$HOME/.gitignore" ]]; then
    mv "$HOME/.gitignore" "$HOME/.gitignore.bak"
    warn 'Existing ~/.gitignore backed up to ~/.gitignore.bak'
fi
ln -sfn "$DOTFILES_DIR/.gitignore_global" "$HOME/.gitignore"
ok '.gitignore_global symlinked to ~/.gitignore'

# 14. Symlink .gitconfig
info 'Symlinking .gitconfig...'
if [[ -f "$HOME/.gitconfig" && ! -L "$HOME/.gitconfig" ]]; then
    mv "$HOME/.gitconfig" "$HOME/.gitconfig.bak"
    warn 'Existing .gitconfig backed up to ~/.gitconfig.bak'
fi
ln -sfn "$DOTFILES_DIR/.gitconfig" "$HOME/.gitconfig"
ok '.gitconfig symlinked'

# 15. Set up SSH config
info 'Setting up SSH config...'
mkdir -p "$HOME/.ssh/config.d"
chmod 700 "$HOME/.ssh" "$HOME/.ssh/config.d"
ln -sfn "$DOTFILES_DIR/.ssh/config.d/github" "$HOME/.ssh/config.d/github"
ok '.ssh/config.d/github symlinked'
if [[ -f "$HOME/.ssh/config" && ! -L "$HOME/.ssh/config" ]]; then
    mv "$HOME/.ssh/config" "$HOME/.ssh/config.bak"
    warn 'Existing ~/.ssh/config backed up to ~/.ssh/config.bak'
fi
ln -sfn "$DOTFILES_DIR/.ssh/config" "$HOME/.ssh/config"
ok '.ssh/config symlinked'
for pubkey in "$DOTFILES_DIR"/.ssh/*.pub; do
    ln -sfn "$pubkey" "$HOME/.ssh/$(basename "$pubkey")"
done
ok 'SSH public keys symlinked'

# 16. Symlink iTerm2 Dynamic Profile
info 'Symlinking iTerm2 profile...'
mkdir -p "$HOME/Library/Application Support/iTerm2/DynamicProfiles"
ln -sfn "$DOTFILES_DIR/iterm2/jstroop.json" "$HOME/Library/Application Support/iTerm2/DynamicProfiles/jstroop.json"
ok 'iTerm2 profile symlinked'

# 17. Symlink Claude Code agents, workflows and rules (left writable, unlike the dotfiles in step 19)
info 'Symlinking Claude Code agents, workflows and rules...'
link_claude_dir agents
link_claude_dir workflows
link_claude_dir rules
ok 'Claude Code agents, workflows and rules symlinked'

# 18. Apply macOS customizations
"$DOTFILES_DIR/macos.sh"

# 19. Make deployed dotfiles read-only to prevent accidental edits
info 'Making deployed dotfiles read-only...'
chmod a-w "$DOTFILES_DIR/.zprofile" "$DOTFILES_DIR/.zshrc" "$DOTFILES_DIR/.gitconfig" "$DOTFILES_DIR/.gitignore_global"
find "$DOTFILES_DIR/.zsh" -type f -exec chmod a-w {} +
ok 'Deployed dotfiles are now read-only'

echo ''
info 'Done! Run `exec zsh` to reload your shell.'
