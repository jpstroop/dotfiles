#!/bin/zsh
# usage: merge_pr.sh <github-repo> <pr-number> <local-dir>
export PATH="$HOME/.asdf/shims:/opt/homebrew/bin:$PATH"
repo=$1
n=$2
dir=$3
for i in $(seq 1 30); do
  gh pr checks $n -R jpstroop/$repo 2>/dev/null | grep -qE 'pass|fail|pending' && break
  sleep 10
done
gh pr checks $n -R jpstroop/$repo --watch --fail-fast >/dev/null 2>&1
gh pr checks $n -R jpstroop/$repo 2>/dev/null | awk '{print $2}' | grep -qvE '^pass$|^skipping$' && {
  echo "CI FAILED on $repo#$n"
  gh pr checks $n -R jpstroop/$repo; exit 1
}
commits=$(gh pr view $n -R jpstroop/$repo --json commits --jq '.commits[]|"- \(.oid[0:7]) \(.messageHeadline)"')
issues=$(gh pr view $n -R jpstroop/$repo --json body --jq .body | grep -oE '^Closes #[0-9]+' | grep -oE '[0-9]+')
branch=$(gh pr view $n -R jpstroop/$repo --json headRefName -q .headRefName)
title=$(gh pr view $n -R jpstroop/$repo --json title --jq .title)
message=$(gh pr view $n -R jpstroop/$repo --json body --jq .body)
gh pr merge $n -R jpstroop/$repo --squash --delete-branch --subject "$title (#$n)" --body "$message" >/dev/null 2>&1
state=$(gh pr view $n -R jpstroop/$repo --json state,mergeCommit --jq '.state+" "+.mergeCommit.oid[0:7]')
[[ $state == MERGED* ]] || {
  echo "MERGE FAILED $repo#$n: $state"; exit 1
}
sha=${state#* }
cd $dir && cur=$(git branch --show-current)
if [[ $cur == $branch ]]; then git switch -q main; fi
if [[ $(git branch --show-current) == main ]]; then git pull -q --ff-only; fi
git fetch -q origin main:main 2>/dev/null
git branch -q -D $branch 2>/dev/null
for i in ${(f)issues}; do
  earlier=$(git log main -E --grep="Part of #$i([^0-9]|$)" --format='- %h %s' | grep -v "^- $sha")
  body="Done in #$n, squash-merged to main as $sha, not yet released. Branch commits:

$commits"
  [[ -n $earlier ]] && body="$body

Earlier pull requests on this ticket, already on main:

$earlier"
  gh issue comment $i -R jpstroop/$repo --body "$body" >/dev/null && echo "commented #$i"
done
echo "$repo#$n merged as $sha; local on $(git branch --show-current)"
