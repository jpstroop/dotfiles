export const meta = {
  name: 'ticket-loop',
  description: 'Engineer writes each ticket, an independent reviewer approves it, then the lead merges it; one ticket per repo per run, repos side by side',
  whenToUse: 'Working through GitHub issues one pull request per ticket, with javascript-expert-engineer writing and code-reviewer approving before any merge',
  phases: [
    { title: 'Write', detail: 'javascript-expert-engineer implements the ticket and opens a PR' },
    { title: 'Review', detail: 'code-reviewer sees only the ticket and the diff' },
    { title: 'Fix', detail: 'the engineer fixes or rebuts each finding' },
      ],
}

// args: {
//   repos: [{ repo: 'dovetail_designer', dir: '/abs/path', tickets: [{ number: 25, pr?: 43, notes?: '...' }] }],
//   maxRounds?: 3,
//   mergeScript: '/abs/path/merge_pr.sh',   // zsh merge_pr.sh <repo> <pr> <dir>
//   logPath: '/abs/path/review-log.md',
//   scratch: '/abs/scratch/dir',
// }

const MAX_ROUNDS = args.maxRounds ?? 3
const OWNER = 'jpstroop'

const PR_SCHEMA = {
  type: 'object',
  properties: {
    pr: { type: 'number' },
    branch: { type: 'string' },
    summary: { type: 'string' },
  },
  required: ['pr', 'branch', 'summary'],
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['APPROVE', 'CHANGES_REQUESTED'] },
    summary: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocking', 'should-fix', 'nit'] },
          location: { type: 'string' },
          problem: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['severity', 'location', 'problem', 'fix'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
}

const FIX_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    rebuttals: {
      type: 'array',
      items: {
        type: 'object',
        properties: { finding: { type: 'string' }, evidence: { type: 'string' } },
        required: ['finding', 'evidence'],
      },
    },
  },
  required: ['summary', 'rebuttals'],
}

const RULES = `Process (strict):
- Read the ticket and its comments with gh. A comment from the lint work may list exemptions in eslint.config.js that this ticket should remove; remove them.
- Unless the ticket says otherwise, the change preserves behavior: what users see, outputs, drawings, print, names and codes, and the saved document format must not change. Where the ticket proposes something that would change those or the words the tool uses, leave that part out and say so.
- Before coding, list how the change could go wrong and make sure a test covers each; write those tests first where coverage doesn't already pin the behavior. Validate values from files, storage or URLs where they enter, and order writes so a failure at any step leaves things consistent.
- Run npm run gates on its own and check it passed before each commit; never chain a commit after a piped gate run.
- Small logical commits staged by explicit path; each body names the ticket ("Part of #N."), the last "Closes #N.". No mentions of AI, Claude, agents, sessions or local docs anywhere; no Co-Authored-By or "Generated with" lines; comments TSDoc only (plus Whelan citations and INTERPRETATION markers where the project uses them).
- If package.json has an e2e script, run npm run build and npx playwright test --project=chrome --project=firefox before finishing.
- Never force-push, rewrite history, bump the version or merge. Never touch untracked designs/ or renders/ folders, and don't edit .claude/.
- Re-read your full diff against the ticket and these points before finishing.`

function findingsText(findings) {
  return findings
    .map((f, i) => `${i + 1}. [${f.severity}] ${f.location}: ${f.problem} Fix: ${f.fix}`)
    .join('\n')
}

async function write(r, t) {
  return agent(
    `Implement GitHub issue ${OWNER}/${r.repo}#${t.number} in ${r.dir}. Start from an up-to-date main on a new branch (git switch main && git pull --ff-only && git switch -c <short-name>). ${t.notes ?? ''}

${RULES}

When done, push the branch and open a PR with gh pr create: the title is a short imperative subject and the body a brief why in the owner's plain voice ending "Closes #${t.number}." (squash merges make them the commit on main). Return the PR number, the branch and a short summary.`,
    { label: `Write ${r.repo}#${t.number}`, phase: 'Write', agentType: 'javascript-expert-engineer', schema: PR_SCHEMA },
  )
}

async function review(r, t, pr, round, history) {
  const prior = history.length
    ? `\n\nThis is round ${round}. Earlier rounds requested these changes, and the engineer answered as follows; check each one, then review the whole diff fresh:\n${history
        .map(
          (h) =>
            `Round ${h.round} findings:\n${findingsText(h.findings)}${
              h.rebuttals.length
                ? `\nRebutted with evidence:\n${h.rebuttals.map((x) => `- ${x.finding}: ${x.evidence}`).join('\n')}`
                : ''
            }`,
        )
        .join('\n\n')}`
    : ''
  return agent(
    `Review pull request ${OWNER}/${r.repo}#${pr} against its ticket, ${OWNER}/${r.repo}#${t.number} (gh issue view ${t.number} --repo ${OWNER}/${r.repo}; gh pr diff ${pr} --repo ${OWNER}/${r.repo}). The repository is ${r.dir}; its local CLAUDE.md holds the project rules. Don't modify that checkout; to run anything, clone under ${args.scratch}/${r.repo}-${pr}-r${round}/ and check out the PR there, and delete the clone when done. Unless the ticket says otherwise, nothing users see may change. Return APPROVE or CHANGES_REQUESTED with verified findings; nits alone don't block approval.${prior}`,
    { label: `Review ${r.repo}#${pr} r${round}`, phase: 'Review', agentType: 'code-reviewer', schema: VERDICT_SCHEMA },
  )
}

async function fix(r, t, pr, branch, round, verdict) {
  return agent(
    `The independent reviewer returned CHANGES REQUESTED on ${OWNER}/${r.repo}#${pr} (ticket #${t.number}), round ${round}. In ${r.dir}, check out branch ${branch} (git switch ${branch} && git pull --ff-only), then fix each finding as new commits, or rebut it with concrete evidence (a command and its output, a test, a citation). Push with a normal push when done.

Findings:
${findingsText(verdict.findings)}

${RULES}

Return a short summary of what you changed and any rebuttals with their evidence.`,
    { label: `Fix ${r.repo}#${pr} r${round}`, phase: 'Fix', agentType: 'javascript-expert-engineer', schema: FIX_SCHEMA },
  )
}

function logEntry(r, t, pr, rounds, outcome) {
  const lines = [`\n## ${r.repo}#${pr} (ticket #${t.number})\n`]
  for (const x of rounds) {
    if (x.engineer) lines.push(`**Engineer, round ${x.round}:** ${x.engineer}\n`)
    if (x.verdict) {
      lines.push(`**Reviewer, round ${x.round}: ${x.verdict.verdict.replace('_', ' ')}.** ${x.verdict.summary}`)
      if (x.verdict.findings.length) lines.push(findingsText(x.verdict.findings))
      lines.push('')
    }
    if (x.rebuttals && x.rebuttals.length)
      lines.push(`**Engineer rebuttals:** ${x.rebuttals.map((y) => `${y.finding}: ${y.evidence}`).join('; ')}\n`)
  }
  lines.push(`**${outcome}**\n`)
  return lines.join('\n')
}

function finish(r, t, pr, rounds, approved) {
  const outcome = approved
    ? 'Approved; merged by the lead after green CI.'
    : `Not approved after ${MAX_ROUNDS} rounds; left open for Jon.`
  return { repo: r.repo, dir: r.dir, ticket: t.number, pr, approved, logEntry: logEntry(r, t, pr, rounds, outcome) }
}

async function runTicket(r, t) {
  let pr = t.pr
  let branch = t.branch
  const rounds = []
  if (pr === undefined) {
    const w = await write(r, t)
    if (!w) return { ticket: t.number, pr: null, approved: false, output: 'engineer failed' }
    pr = w.pr
    branch = w.branch
    rounds.push({ round: 1, engineer: w.summary })
  } else {
    rounds.push({ round: 1, engineer: 'PR opened before this run.' })
  }
  if (branch === undefined) branch = `(see gh pr view ${pr})`
  const history = []
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const v = await review(r, t, pr, round, history)
    if (!v) return { ticket: t.number, pr, approved: false, output: 'reviewer failed' }
    rounds[rounds.length - 1].verdict = v
    log(`${r.repo}#${pr} round ${round}: ${v.verdict}`)
    if (v.verdict === 'APPROVE') return finish(r, t, pr, rounds, true)
    if (round === MAX_ROUNDS) break
    const f = await fix(r, t, pr, branch, round, v)
    if (!f) return { ticket: t.number, pr, approved: false, output: 'engineer fix failed' }
    rounds[rounds.length - 1].rebuttals = f.rebuttals
    history.push({ round, findings: v.findings, rebuttals: f.rebuttals })
    rounds.push({ round: round + 1, engineer: f.summary })
  }
  return finish(r, t, pr, rounds, false)
}

async function runRepo(r) {
  const t = r.tickets[0]
  if (r.tickets.length > 1) log(`${r.repo}: running #${t.number} only; the lead merges between runs, so later tickets wait`)
  const res = await runTicket(r, t)
  log(`${r.repo}#${t.number}: ${res.approved ? 'approved, ready to merge' : res.output ?? 'not approved'}`)
  return res
}

return parallel(args.repos.map((r) => () => runRepo(r)))
