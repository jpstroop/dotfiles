#!/bin/zsh
# usage: merge_pr.sh [--no-ci] [--base <branch> | --rebase] <github-repo> <pr-number> <local-dir>
#        merge_pr.sh --update <feature-branch> <github-repo> <local-dir>
# A pull request is squash-merged into main, or into the feature branch given with --base.
# --rebase merges a feature branch's pull request into main by rebase, one commit per squashed pull request.
# --no-ci merges a pull request that has no checks without waiting for any to appear; checks it has must still pass.
# --update merges main into a feature branch on GitHub to keep it current.
# exit status: 0 done, 1 not merged or not confirmed, 2 merged but a later step failed,
#   3 already merged before this run, which changed nothing
export PATH="$PATH:$HOME/.asdf/shims:/opt/homebrew/bin"
setopt no_unset

owner=jpstroop
poll_seconds=10
register_polls=30
finish_polls=360
confirm_reads=5
usage="usage: merge_pr.sh [--no-ci] [--base <branch> | --rebase] <github-repo> <pr-number> <local-dir>, or merge_pr.sh --update <feature-branch> <github-repo> <local-dir>"

refuse() {
  print -ru2 -- "NOT MERGED: $1"
  exit 1
}

no_ci=0
rebase=0
target=
update=
words=()
while (( $# )); do
  case $1 in
    --no-ci) no_ci=1 ;;
    --rebase) rebase=1 ;;
    --base|--update)
      (( $# > 1 )) || refuse "$1 needs a branch name"
      [[ $2 =~ '^[A-Za-z0-9._][A-Za-z0-9._/-]*$' ]] || refuse "'$2' is not a branch name"
      if [[ $1 == --base ]]; then target=$2; else update=$2; fi
      shift
      ;;
    -*) refuse "unknown option $1" ;;
    *) words+=("$1") ;;
  esac
  shift
done
if [[ -n $update ]]; then
  (( ! no_ci && ! rebase )) && [[ -z $target ]] || refuse "--update takes no other options"
  [[ $update != main ]] || refuse "--update merges main into a feature branch, not into main"
  (( $#words == 2 )) || refuse "$usage"
  repo=$words[1]
  dir=$words[2]
else
  (( $#words == 3 )) || refuse "$usage"
  repo=$words[1]
  n=$words[2]
  dir=$words[3]
  [[ $n =~ '^[1-9][0-9]*$' ]] || refuse "'$n' is not a pull request number"
  (( ! rebase )) || [[ ${target:-main} == main ]] || refuse "--rebase merges only into main"
  target=${target:-main}
fi
[[ $repo =~ '^[A-Za-z0-9._-]+$' ]] || refuse "'$repo' is not a repository name; give it without the owner"
[[ -d $dir ]] || refuse "'$dir' is not a folder"
[[ $(git -C "$dir" rev-parse --is-inside-work-tree) == true ]] || refuse "$dir is not a git checkout"
slug=$owner/$repo

origin=$(git -C "$dir" config --get remote.origin.url)
origin=${${${origin:l}%/}%.git}
[[ $origin =~ '^(https://([^/@]+@)?|ssh://git@|git@)github\.com[:/](.+)$' && $match[3] == ${slug:l} ]] ||
  refuse "$dir is not a checkout of $slug"

errors=$(mktemp) || refuse "couldn't make a temporary file"
trap 'rm -f "$errors"' EXIT
problems=()

local_git() {
  git -C "$dir" "$@"
}
# Brings the local branch $1 up to date with GitHub, first switching to it from the branch $2 if that is checked out.
sync_local() {
  local into=$1 leaving=${2-}
  local_git fetch -q origin +refs/heads/${into}:refs/remotes/origin/$into || return 1
  if [[ -n $leaving && $leaving != $into && $(local_git branch --show-current) == $leaving ]]; then
    local_git switch -q $into || problems+=("couldn't switch $dir to $into")
  fi
  if [[ $(local_git branch --show-current) == $into ]]; then
    local_git merge -q --ff-only refs/remotes/origin/$into
  else
    local_git fetch -q . refs/remotes/origin/${into}:refs/heads/$into
  fi || problems+=("couldn't bring $into up to date in $dir")
}
report() {
  print -r -- "$1; local on $(local_git branch --show-current)"
  if (( $#problems )); then
    print -ru2 -- "THE MERGE WENT THROUGH, but not everything after it:"
    print -rlu2 -- "- "$^problems
    exit 2
  fi
  exit 0
}

if [[ -n $update ]]; then
  if ! merged=$(gh api -X POST repos/$slug/merges -f base=$update -f head=main \
    -f commit_message="Merge main into $update" 2>"$errors"); then
    cat "$errors" >&2
    grep -q 'HTTP 409' "$errors" &&
      refuse "main and $update conflict; merge main into $update in a checkout, resolve the conflicts and push"
    refuse "couldn't merge main into $update; see the error above"
  fi
  if [[ -z $merged ]]; then
    outcome="$update already has everything on main"
  else
    sha=$(jq -er '.sha | select(test("\\S"))' <<< "$merged" 2>/dev/null) || {
      print -ru2 -- "MERGED main into $update, but couldn't read the merge commit; the local checkout was left alone"
      exit 2
    }
    outcome="merged main into $update as ${sha[1,7]}"
  fi
  sync_local $update || problems+=("couldn't fetch $update into $dir")
  report "$outcome"
fi

field() {
  jq -er --arg slug "${slug:l}" --arg target "$target" "$1" <<< "$details"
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
    | .number] as $closing
    | if $target == "main" then $closing else
        $closing + [.body | scan("(?i)\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+#([0-9]+)\\b") | .[0] | tonumber]
        | unique
      end
    | join("\n")') || refuse "couldn't read the tickets $repo#$n closes"
  [[ $state == OPEN ]] || refuse "$repo#$n is $state, not open"
  [[ $base == $target ]] || refuse "$repo#$n merges into $base, not $target"
}
read_pull_request

if (( rebase )); then
  allowed=$(gh repo view $slug --json rebaseMergeAllowed | jq -r '.rebaseMergeAllowed | tostring' 2>/dev/null)
  case $allowed in
    true) ;;
    false) refuse "$slug doesn't allow rebase merges; turn on \"Allow rebase merging\" in its settings on GitHub, then run again" ;;
    *) refuse "couldn't read whether $slug allows rebase merges" ;;
  esac
fi
checked=$head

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
    none) (( ! no_ci && ++unregistered < register_polls )) || break ;;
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

if (( rebase )); then
  before=$(gh api repos/$slug/git/ref/heads/main | jq -er '.object.sha | select(test("^[0-9a-f]{40}$"))' 2>/dev/null) ||
    refuse "couldn't read the commit main is on"
  gh pr merge $n -R $slug --rebase --delete-branch --match-head-commit $head
else
  gh pr merge $n -R $slug --squash --delete-branch --match-head-commit $head \
    --subject "$title (#$n)" --body "$message"
fi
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
  hint=
  (( rebase )) && hint="; GitHub rebases only a branch that applies to main without conflicts, in a repository that allows rebase merges"
  (( merge_status == 0 )) || [[ $state == unknown ]] ||
    refuse "$repo#$n is still $state after gh pr merge failed; see the error above$hint"
  print -ru2 -- "NOT CONFIRMED: gh pr merge exited with $merge_status and the state of $repo#$n is $state; check it on GitHub. If it was merged, the local checkout and the tickets still need updating"
  exit 1
fi
short=${sha[1,7]}

(( merge_status == 0 )) || problems+=("gh reported an error after merging; the remote branch $branch may still be there")

if sync_local $target $branch; then
  tip=$(local_git rev-parse -q --verify "refs/heads/$branch")
  if [[ -n $tip && $branch != $target ]]; then
    if (( ${pushed[(Ie)$tip]} )) || local_git merge-base --is-ancestor $tip refs/remotes/origin/$target; then
      local_git branch -q -D -- "$branch" || problems+=("couldn't delete the local branch $branch")
    else
      print -r -- "kept the local branch $branch: it has commits that aren't in the pull request"
    fi
  fi
else
  problems+=("couldn't fetch $target into $dir; the local branches were left alone and a ticket's list of earlier pull requests may be short")
fi

if (( rebase )); then
  landed=$(local_git merge-base --is-ancestor $before $sha 2>/dev/null &&
    local_git log --reverse --format='%H - %h %s' "$before..$sha" 2>/dev/null)
  outcome="Done in #$n, rebase-merged to main, not yet released. Commits now on main:

$(cut -d' ' -f2- <<< "$landed")"
elif [[ $target == main ]]; then
  landed=$sha
  outcome="Done in #$n, squash-merged to main as $short, not yet released. Branch commits:

$commits"
else
  landed=$sha
  outcome="Done in #$n, squash-merged to the feature branch $target as $short, not on main yet. Branch commits:

$commits"
fi
skip=(${(f)"$(cut -d' ' -f1 <<< "$landed")"})

if [[ -z $landed ]]; then
  problems+=("couldn't list the commits $repo#$n put on main; no ticket was commented on")
else
  [[ -n $tickets ]] || print -r -- "$repo#$n closes no tickets in $slug"
  for ticket in ${(f)tickets}; do
    mentions=$(local_git log refs/remotes/origin/$target -E --grep="Part of #$ticket([^0-9]|$)" --format='%H - %h %s') ||
      problems+=("couldn't look up the earlier pull requests on #$ticket")
    earlier=()
    for line in ${(f)mentions}; do
      (( ${skip[(Ie)${line%% *}]} )) || earlier+=("${line#* }")
    done
    comment=$outcome
    (( $#earlier )) && comment="$comment

Earlier pull requests on this ticket, already on $target:

${(F)earlier}"
    if gh issue comment $ticket -R $slug --body "$comment" >/dev/null; then
      print -r -- "commented on #$ticket"
    else
      problems+=("couldn't comment on #$ticket")
    fi
  done
fi

report "$repo#$n merged as $short"
