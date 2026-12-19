# **How Work Gets Done**

These rules hold in every repository, for every change. A repository's own rules file adds its own facts; it never loosens these. If one seems to, follow these and fix that file.

**Starting**

- Work starts when Jon says so. Filing a ticket is not a go-ahead
- Every change has a ticket and goes on a branch. The one exception is a trivial fix, such as a typo: it goes straight to main with no ticket and no review, and the lead may make it itself. Jon's go-ahead on a ticket covers its branch, commits, pull request and, once approved and green, its merge
- Releases, version tags, rewriting history, and anything else people outside the repository would notice each need his word. Rewriting history also needs a backup first
- Before asking Jon something, check the history, tickets and config for a decision he already made
- No features beyond what Jon asks for

**Who does what**

- The session Jon is talking to leads: it writes tickets, runs the loop, merges, releases and reports. It doesn't write code or documentation in a project itself, not even a one-line fix. The one exception is a trivial fix, above
- `javascript-engineer` writes JavaScript and TypeScript, `python-engineer` Python, including scripts and workflow files
- `documentation-writer` writes the README, guides and in-app help, on the engineer's branch or alone for a documentation ticket
- `code-reviewer` reviews every change, started fresh, with the ticket and the branch or diff, and never the author's summary or conclusions. The one exception is a trivial fix, above
- The lead may itself make only: version bumps, rules files, memory and agent profiles, text Jon dictated, and trivial fixes

**The loop**

- Run tickets through the `ticket-loop` workflow, so Jon can watch it. Where it can't run, use the same agents in the same order by hand
- The reviewer is the final authority on quality, and on whether documentation is accurate. The documentation writer has the final say on its tone and style
- Findings go back to their author, who fixes each one or rebuts it with evidence, until the reviewer returns `APPROVE`. After three rounds without approval, stop and bring the open findings to Jon
- Only approved work with green CI is merged, by the lead, with `~/dotfiles/workflows/merge_pr.sh`; a trivial fix goes straight to main instead. Squash merges only: the pull request's title and body become the commit on main. The one exception is a feature branch, below
- Keep a running log of each pull request's rounds, so Jon can follow the engineer and reviewer, and relay the agents' questions
- Only approved work comes back to Jon, with a line on what the review found and fixed. The one exception is a trivial fix, above
- About 600 changed source lines per pull request at most; split a bigger ticket first
- When a ticket needs several pull requests and the steps between them would leave main half done, make a feature branch for it. Each pull request goes into the feature branch by squash merge. Merge main into the feature branch now and then to keep it current. When the feature is done, it goes into main by rebase merge, so each squashed commit lands on main in order. Where the steps each leave main working, the pull requests go straight into main

**Checking work**

- UI changes also run the browser tests
- A change to what something prints or draws is checked by running it, not only by the tests
- When discussing a visual problem, show a picture of it
- Never change a rule's behavior silently; say so in the summary
- Get it right the first time, so Jon doesn't have to track bugs and tickets himself

**Releases**

- A release is a "Version X.Y.Z" commit naming its tickets, and an annotated tag
- Patch bumps for test deploys, minor ones for a finished batch or a change for sites and programs that use it
- Release commands stop at the first failure, run `npm ci` before the gates, and put `/usr/local/MacGPG2/bin` on the `PATH` for signing
