#!/bin/zsh
# usage: merge_pr.sh [--no-ci] <github-repo> <pr-number> <local-dir>
# exit status: 0 done, 1 not merged or not confirmed, 2 merged but a later step failed,
#   3 already merged before this run, which changed nothing
export PATH="$PATH:$HOME/.asdf/shims:/opt/homebrew/bin"
setopt no_unset

owner=jpstroop
poll_seconds=10
register_polls=30
finish_polls=360
confirm_reads=5

refuse() {
  print -ru2 -- "NOT MERGED: $1"
  exit 1
}

no_ci=0
words=()
for word in "$@"; do
  case $word in
    --no-ci) no_ci=1 ;;
    -*) refuse "unknown option $word" ;;
    *) words+=("$word") ;;
  esac
done
(( $#words == 3 )) || refuse "usage: merge_pr.sh [--no-ci] <github-repo> <pr-number> <local-dir>"
repo=$words[1]
n=$words[2]
dir=$words[3]
[[ $repo =~ '^[A-Za-z0-9._-]+$' ]] || refuse "'$repo' is not a repository name; give it without the owner"
[[ $n =~ '^[1-9][0-9]*$' ]] || refuse "'$n' is not a pull request number"
[[ -d $dir ]] || refuse "'$dir' is not a folder"
[[ $(git -C "$dir" rev-parse --is-inside-work-tree) == true ]] || refuse "$dir is not a git checkout"
slug=$owner/$repo

origin=$(git -C "$dir" config --get remote.origin.url)
origin=${${${origin:l}%/}%.git}
[[ $origin =~ '^(https://([^/@]+@)?|ssh://git@|git@)github\.com[:/](.+)$' && $match[3] == ${slug:l} ]] ||
  refuse "$dir is not a checkout of $slug"

field() {
  jq -er --arg slug "${slug:l}" "$1" <<< "$details"
}
text() {
  field "$1 | select(test(\"\\\\S\"))" || refuse "$repo#$n has no readable ${1#.}"
}
already_merged() {
  local commit
  commit=$(field '.mergeCommit.oid | select(test("\\S"))' 2>/dev/null) &&
    commit=" as ${commit[1,7]}" || commit=", but couldn't read the merge commit"
  print -ru2 -- "ALREADY MERGED: $repo#$n was merged before this run$commit; the local checkout and the tickets were left alone"
  exit 3
}
read_pull_request() {
  details=$(gh pr view $n -R $slug --json \
    title,body,state,mergeCommit,baseRefName,headRefName,headRefOid,commits,closingIssuesReferences) ||
    refuse "couldn't read $repo#$n"
  state=$(text .state) || exit 1
  [[ $state != MERGED ]] || already_merged
  title=$(text .title) || exit 1
  message=$(text .body) || exit 1
  base=$(text .baseRefName) || exit 1
  branch=$(text .headRefName) || exit 1
  head=$(text .headRefOid) || exit 1
  commits=$(field '.commits[] | "- \(.oid[0:7]) \(.messageHeadline)"') ||
    refuse "couldn't read the commits of $repo#$n"
  pushed=(${(f)"$(field '.commits[].oid')"} $head)
  tickets=$(field '[.closingIssuesReferences[]
    | select("\(.repository.owner.login)/\(.repository.name)" | ascii_downcase == $slug)
    | .number] | join("\n")') || refuse "couldn't read the tickets $repo#$n closes"
  [[ $state == OPEN ]] || refuse "$repo#$n is $state, not open"
  [[ $base == main ]] || refuse "$repo#$n merges into $base, not main"
}
read_pull_request
checked=$head

errors=$(mktemp) || refuse "couldn't make a temporary file"
trap 'rm -f "$errors"' EXIT
unregistered=0
unfinished=0
while true; do
  if checks=$(gh pr checks $n -R $slug --json name,bucket 2>"$errors"); then
    verdict=$(jq -er '
      if type != "array" then error("not a list of checks")
      elif length == 0 then "none"
      elif all(.[]; .bucket | IN("pass", "skipping")) then "passed"
      elif all(.[]; .bucket | IN("pass", "skipping", "pending")) then "pending"
      else "failed" end' <<< "$checks") || refuse "couldn't understand the checks on $repo#$n"
  elif grep -q '^no checks reported' "$errors"; then
    verdict=none
  else
    cat "$errors" >&2
    refuse "couldn't read the checks on $repo#$n"
  fi
  case $verdict in
    none) (( ++unregistered < register_polls )) || break ;;
    pending) (( ++unfinished < finish_polls )) || break ;;
    *) break ;;
  esac
  sleep $poll_seconds
done
case $verdict in
  passed) ;;
  none)
    (( no_ci )) || refuse "$repo#$n has no checks; if the repository has no CI, run again with --no-ci"
    print -r -- "$repo#$n has no checks; merging without CI because of --no-ci"
    ;;
  pending) refuse "the checks on $repo#$n are still running; run again once they finish" ;;
  *)
    jq -r '.[] | select(.bucket | IN("pass", "skipping") | not) | "\(.bucket)\t\(.name)"' <<< "$checks" >&2
    refuse "CI failed on $repo#$n"
    ;;
esac

read_pull_request
[[ $head == $checked ]] || refuse "$repo#$n has new commits since the checks were read; run again"

gh pr merge $n -R $slug --squash --delete-branch --match-head-commit $head \
  --subject "$title (#$n)" --body "$message"
merge_status=$?
for (( reads = 1; reads <= confirm_reads; reads++ )); do
  merged=$(gh pr view $n -R $slug --json state,mergeCommit)
  state=$(jq -er .state <<< "$merged") || state=unknown
  sha=$(jq -er .mergeCommit.oid <<< "$merged") || sha=
  [[ $state == MERGED && -n $sha ]] && break
  (( reads == confirm_reads )) || sleep $poll_seconds
done
if [[ $state == MERGED && -z $sha ]]; then
  print -ru2 -- "MERGED $repo#$n, but couldn't read the merge commit; the local checkout and the tickets were left alone"
  exit 2
elif [[ $state != MERGED ]]; then
  (( merge_status == 0 )) || [[ $state == unknown ]] ||
    refuse "$repo#$n is still $state after gh pr merge failed; see the error above"
  print -ru2 -- "NOT CONFIRMED: gh pr merge exited with $merge_status and the state of $repo#$n is $state; check it on GitHub. If it was merged, the local checkout and the tickets still need updating"
  exit 1
fi
short=${sha[1,7]}

problems=()
(( merge_status == 0 )) || problems+=("gh reported an error after merging; the remote branch $branch may still be there")

local_git() {
  git -C "$dir" "$@"
}
if local_git fetch -q origin +refs/heads/main:refs/remotes/origin/main; then
  if [[ $branch != main && $(local_git branch --show-current) == $branch ]]; then
    local_git switch -q main || problems+=("couldn't switch $dir to main")
  fi
  if [[ $(local_git branch --show-current) == main ]]; then
    local_git merge -q --ff-only refs/remotes/origin/main
  else
    local_git fetch -q . refs/remotes/origin/main:refs/heads/main
  fi || problems+=("couldn't bring main up to date in $dir")

  tip=$(local_git rev-parse -q --verify "refs/heads/$branch")
  if [[ -n $tip && $branch != main ]]; then
    if (( ${pushed[(Ie)$tip]} )) || local_git merge-base --is-ancestor $tip refs/remotes/origin/main; then
      local_git branch -q -D -- "$branch" || problems+=("couldn't delete the local branch $branch")
    else
      print -r -- "kept the local branch $branch: it has commits that aren't in the pull request"
    fi
  fi
else
  problems+=("couldn't fetch main into $dir; the local branches were left alone and a ticket's list of earlier pull requests may be short")
fi

[[ -n $tickets ]] || print -r -- "$repo#$n closes no tickets in $slug"
for ticket in ${(f)tickets}; do
  mentions=$(local_git log refs/remotes/origin/main -E --grep="Part of #$ticket([^0-9]|$)" --format='%H - %h %s') ||
    problems+=("couldn't look up the earlier pull requests on #$ticket")
  earlier=$(grep -v "^$sha " <<< "$mentions" | cut -d' ' -f2-)
  comment="Done in #$n, squash-merged to main as $short, not yet released. Branch commits:

$commits"
  [[ -n $earlier ]] && comment="$comment

Earlier pull requests on this ticket, already on main:

$earlier"
  if gh issue comment $ticket -R $slug --body "$comment" >/dev/null; then
    print -r -- "commented on #$ticket"
  else
    problems+=("couldn't comment on #$ticket")
  fi
done

print -r -- "$repo#$n merged as $short; local on $(local_git branch --show-current)"
if (( $#problems )); then
  print -ru2 -- "THE MERGE WENT THROUGH, but not everything after it:"
  print -rlu2 -- "- "$^problems
  exit 2
fi
