export const meta = {
  name: 'ticket-loop',
  description: 'Engineer writes each ticket, the documentation writer updates its docs, an independent reviewer approves both, then the lead merges; one ticket per repo per run, repos side by side',
  whenToUse: 'Working through GitHub issues one pull request per ticket, with javascript-engineer writing the code, documentation-writer the docs, and code-reviewer approving before any merge',
  phases: [
    { title: 'Write', detail: 'javascript-engineer implements the ticket and opens a PR' },
    { title: 'Document', detail: 'documentation-writer updates the README, guides and in-app help when the change calls for it, or writes a docs-only ticket' },
    { title: 'Review', detail: 'code-reviewer sees only the ticket and the diff' },
    { title: 'Fix', detail: 'the engineer answers findings on code, the documentation writer findings on docs' },
  ],
}

// args: {
//   repos: [{ repo: 'dovetail_designer', dir: '/abs/path', tickets: [{ number: 25, pr?: 43, branch?: 'name', docsOnly?: true, notes?: '...',
//     history?: [...], decisions?: '...' }] }],   // to go on with a PR left open: its result's history, and the owner's rulings
//   maxRounds?: 3,
//   mergeScript: '/abs/path/merge_pr.sh',   // zsh merge_pr.sh <repo> <pr> <dir>
//   logPath: '/abs/path/review-log.md',
//   scratch: '/abs/scratch/dir',
// }

const MAX_ROUNDS = args.maxRounds ?? 3
const OWNER = 'jpstroop'

const DOCS_NEEDED = {
  type: 'array',
  description: 'Each document whose text the change makes wrong or incomplete; empty when none',
  items: {
    type: 'object',
    properties: { file: { type: 'string' }, facts: { type: 'string' } },
    required: ['file', 'facts'],
  },
}

const QUESTIONS = {
  type: 'array',
  description: 'Questions only the owner can answer, with the choice made meanwhile; empty when none',
  items: { type: 'string' },
}

const PR_SCHEMA = {
  type: 'object',
  properties: {
    pr: { type: 'number' },
    branch: { type: 'string' },
    summary: { type: 'string' },
    docs: DOCS_NEEDED,
  },
  required: ['pr', 'branch', 'summary', 'docs'],
}

const DOCS_PR_SCHEMA = {
  type: 'object',
  properties: {
    pr: { type: 'number' },
    branch: { type: 'string' },
    summary: { type: 'string' },
    questions: QUESTIONS,
  },
  required: ['pr', 'branch', 'summary', 'questions'],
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
          area: { type: 'string', enum: ['code', 'docs'] },
          location: { type: 'string' },
          problem: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['severity', 'area', 'location', 'problem', 'fix'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
}

const REBUTTALS = {
  type: 'array',
  items: {
    type: 'object',
    properties: { finding: { type: 'string' }, evidence: { type: 'string' } },
    required: ['finding', 'evidence'],
  },
}

const FIX_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' }, rebuttals: REBUTTALS, docs: DOCS_NEEDED },
  required: ['summary', 'rebuttals', 'docs'],
}

const DOCS_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string' }, rebuttals: REBUTTALS, questions: QUESTIONS },
  required: ['summary', 'rebuttals', 'questions'],
}

const RULES = `Process (strict):
- Read the ticket and its comments with gh. A comment from the lint work may list exemptions in eslint.config.js that this ticket should remove; remove them.
- Unless the ticket says otherwise, the change preserves behavior: what users see, outputs, drawings, print, names and codes, and the saved document format must not change. Where the ticket proposes something that would change those or the words the tool uses, leave that part out and say so.
- Before coding, list how the change could go wrong and make sure a test covers each; write those tests first where coverage doesn't already pin the behavior. Validate values from files, storage or URLs where they enter, and order writes so a failure at any step leaves things consistent.
- Run npm run gates on its own and check it passed before each commit; never chain a commit after a piped gate run.
- Small logical commits staged by explicit path; each body names the ticket ("Part of #N."), the last "Closes #N.". No mentions of AI, Claude, agents, sessions or local docs anywhere; no Co-Authored-By or "Generated with" lines; comments TSDoc only (plus Whelan citations and INTERPRETATION markers where the project uses them).
- If package.json has an e2e script, run npm run build and npx playwright test --project=chrome --project=firefox before finishing.
- Never force-push, rewrite history, bump the version or merge. Never touch untracked designs/ or renders/ folders, and don't edit .claude/.
- Leave the prose of the README, guides and in-app Help to the documentation writer, who works on the branch after you. Return each one the change makes wrong or incomplete in docs, with the facts that changed (names, defaults, behavior), and none for a change no reader would notice. TSDoc, --help text, labels and messages are yours, as is any local spec.
- Re-read your full diff against the ticket and these points before finishing.`

const DOCS_RULES = `Process (strict):
- Read the ticket and its comments with gh, then the change itself (git diff main...HEAD). Check each fact in the code or by running it, not from the ticket or the engineer's account.
- Change only documents and the words of in-app help, with any test that quotes those words. Report anything else that needs changing.
- Run npm run gates on its own, if the project has it, and check it passed before each commit.
- Small commits staged by explicit path; each body names the ticket ("Part of #N."). No mentions of AI, Claude, agents, sessions or local docs anywhere; no Co-Authored-By or "Generated with" lines.
- Never force-push, rewrite history, bump the version or merge. Never touch untracked designs/ or renders/ folders, and don't edit .claude/.
- Nobody can answer you during this run. Where your standards say to ask, make the most conservative choice and return the question.`

function findingsText(findings) {
  return findings
    .map((f, i) => `${i + 1}. [${f.severity}, ${f.area}] ${f.location}: ${f.problem} Fix: ${f.fix}`)
    .join('\n')
}

function decided(t) {
  return t.decisions ? `\n\nThe owner has ruled on this; follow it and don't reopen it:\n${t.decisions}` : ''
}

async function write(r, t) {
  return agent(
    `Implement GitHub issue ${OWNER}/${r.repo}#${t.number} in ${r.dir}. Start from an up-to-date main on a new branch (git switch main && git pull --ff-only && git switch -c <short-name>). ${t.notes ?? ''}

${RULES}

When done, push the branch and open a PR with gh pr create: the title is a short imperative subject and the body a brief why in the owner's plain voice ending "Closes #${t.number}." (squash merges make them the commit on main). Return the PR number, the branch and a short summary.`,
    { label: `Write ${r.repo}#${t.number}`, phase: 'Write', agentType: 'javascript-engineer', schema: PR_SCHEMA },
  )
}

function docsText(docs) {
  return docs.map((d) => `- ${d.file}: ${d.facts}`).join('\n')
}

async function writeDocs(r, t) {
  return agent(
    `Write the documentation GitHub issue ${OWNER}/${r.repo}#${t.number} asks for, in ${r.dir}. Start from an up-to-date main on a new branch (git switch main && git pull --ff-only && git switch -c <short-name>). ${t.notes ?? ''}

${DOCS_RULES}

When done, push the branch and open a PR with gh pr create: the title is a short imperative subject and the body a brief why in the owner's plain voice ending "Closes #${t.number}." (squash merges make them the commit on main). Return the PR number, the branch, a short summary and any questions.`,
    { label: `Document ${r.repo}#${t.number}`, phase: 'Document', agentType: 'documentation-writer', schema: DOCS_PR_SCHEMA },
  )
}

async function updateDocs(r, t, pr, branch, docs, findings, phase, label) {
  const asked = [
    docs.length && `The engineer says the change affects these documents; confirm each, and look for others:\n${docsText(docs)}`,
    findings.length &&
      `The independent reviewer has these findings on the documentation. Fix each, or rebut it with concrete evidence. Accuracy is the reviewer's call; tone and style are yours:\n${findingsText(findings)}`,
  ].filter(Boolean)
  return agent(
    `Update the documentation for ${OWNER}/${r.repo}#${pr} (ticket #${t.number}). In ${r.dir}, check out branch ${branch} (git switch ${branch} && git pull --ff-only). Keep to what this change makes wrong or incomplete.

${asked.join('\n\n')}

${DOCS_RULES}${decided(t)}

Push with a normal push when done. If nothing needs changing, commit nothing and say why. Return a short summary, any rebuttals with their evidence, and any questions.`,
    { label, phase, agentType: 'documentation-writer', schema: DOCS_SCHEMA },
  )
}

async function review(r, t, pr, round, history) {
  const prior = history.length
    ? `\n\nThis is round ${round}. Earlier rounds requested these changes, and the authors answered as follows; check each one, then review the whole diff fresh:\n${history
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
    `Review pull request ${OWNER}/${r.repo}#${pr} against its ticket, ${OWNER}/${r.repo}#${t.number} (gh issue view ${t.number} --repo ${OWNER}/${r.repo}; gh pr diff ${pr} --repo ${OWNER}/${r.repo}). The repository is ${r.dir}; its local CLAUDE.md holds the project rules. Don't modify that checkout; to run anything, clone under ${args.scratch}/${r.repo}-${pr}-r${round}/ and check out the PR there, and delete the clone when done. Unless the ticket says otherwise, nothing users see may change. Return APPROVE or CHANGES_REQUESTED with verified findings; nits alone don't block approval. Mark each finding's area: docs for the README, guides and in-app help text, code for everything else. On docs, inaccurate, missing or rule-breaking text can block; the documentation writer decides tone and style, so those are nits at most.${decided(t)}${prior}`,
    { label: `Review ${r.repo}#${pr} r${round}`, phase: 'Review', agentType: 'code-reviewer', schema: VERDICT_SCHEMA },
  )
}

async function fix(r, t, pr, branch, round, findings) {
  return agent(
    `The independent reviewer returned CHANGES REQUESTED on ${OWNER}/${r.repo}#${pr} (ticket #${t.number}), round ${round}. In ${r.dir}, check out branch ${branch} (git switch ${branch} && git pull --ff-only), then fix each finding as new commits, or rebut it with concrete evidence (a command and its output, a test, a citation). Push with a normal push when done.

Findings:
${findingsText(findings)}

${RULES}${decided(t)}

Return a short summary of what you changed, any rebuttals with their evidence, and any documents these fixes affect.`,
    { label: `Fix ${r.repo}#${pr} r${round}`, phase: 'Fix', agentType: 'javascript-engineer', schema: FIX_SCHEMA },
  )
}

function logEntry(r, t, pr, rounds, outcome) {
  const lines = [`\n## ${r.repo}#${pr} (ticket #${t.number})\n`]
  for (const x of rounds) {
    if (x.engineer) lines.push(`**Engineer, round ${x.round}:** ${x.engineer}\n`)
    if (x.writer) lines.push(`**Documentation writer, round ${x.round}:** ${x.writer}\n`)
    if (x.rebuttals && x.rebuttals.length)
      lines.push(`**Rebuttals:** ${x.rebuttals.map((y) => `${y.finding}: ${y.evidence}`).join('; ')}\n`)
    if (x.verdict) {
      lines.push(`**Reviewer, round ${x.round}: ${x.verdict.verdict.replace('_', ' ')}.** ${x.verdict.summary}`)
      if (x.verdict.findings.length) lines.push(findingsText(x.verdict.findings))
      lines.push('')
    }
  }
  lines.push(`**${outcome}**\n`)
  return lines.join('\n')
}

function finish(r, t, pr, branch, rounds, approved, questions, history) {
  const outcome = approved
    ? 'Approved; merged by the lead after green CI.'
    : `Not approved after ${history.length} rounds; left open for Jon.`
  const entry = logEntry(r, t, pr, rounds, outcome)
  const asked = questions.length ? `\n**Questions for Jon:**\n${questions.map((q) => `- ${q}`).join('\n')}\n` : ''
  return { repo: r.repo, dir: r.dir, ticket: t.number, pr, branch, approved, questions, history, logEntry: entry + asked }
}

function failed(t, pr, output) {
  return { ticket: t.number, pr, approved: false, output }
}

async function runTicket(r, t) {
  let pr = t.pr
  let branch = t.branch
  const rounds = []
  const questions = []
  if (pr !== undefined) {
    rounds.push({ round: 1, engineer: 'PR opened before this run.' })
  } else if (t.docsOnly) {
    const w = await writeDocs(r, t)
    if (!w) return failed(t, null, 'documentation writer failed')
    pr = w.pr
    branch = w.branch
    questions.push(...w.questions)
    rounds.push({ round: 1, writer: w.summary })
  } else {
    const w = await write(r, t)
    if (!w) return failed(t, null, 'engineer failed')
    pr = w.pr
    branch = w.branch
    rounds.push({ round: 1, engineer: w.summary })
    if (w.docs.length) {
      const d = await updateDocs(r, t, pr, branch, w.docs, [], 'Document', `Document ${r.repo}#${pr}`)
      if (!d) return failed(t, pr, 'documentation writer failed')
      questions.push(...d.questions)
      rounds[0].writer = d.summary
    }
  }
  if (branch === undefined) branch = `(see gh pr view ${pr})`
  const history = [...(t.history ?? [])]

  // Answers the latest findings and records the answers; returns what failed, if anything.
  async function answer(next) {
    const last = history[history.length - 1]
    const onDocs = last.findings.filter((f) => f.area === 'docs')
    const onCode = last.findings.filter((f) => f.area !== 'docs')
    const rebuttals = []
    let docs = []
    if (onCode.length) {
      const f = await fix(r, t, pr, branch, last.round, onCode)
      if (!f) return 'engineer fix failed'
      next.engineer = f.summary
      rebuttals.push(...f.rebuttals)
      docs = f.docs
    }
    if (onDocs.length || docs.length) {
      const d = await updateDocs(r, t, pr, branch, docs, onDocs, 'Fix', `Fix docs ${r.repo}#${pr} r${last.round}`)
      if (!d) return 'documentation fix failed'
      next.writer = d.summary
      rebuttals.push(...d.rebuttals)
      questions.push(...d.questions)
    }
    history[history.length - 1] = { ...last, rebuttals }
    next.rebuttals = rebuttals
    return undefined
  }

  const first = history.length ? history[history.length - 1].round + 1 : 1
  if (history.length) {
    rounds[0] = { round: first }
    const error = await answer(rounds[0])
    if (error) return failed(t, pr, error)
  }
  const end = first + MAX_ROUNDS - 1
  for (let round = first; round <= end; round++) {
    const v = await review(r, t, pr, round, history)
    if (!v) return failed(t, pr, 'reviewer failed')
    rounds[rounds.length - 1].verdict = v
    log(`${r.repo}#${pr} round ${round}: ${v.verdict}`)
    if (v.verdict === 'APPROVE') return finish(r, t, pr, branch, rounds, true, questions, history)
    history.push({ round, findings: v.findings, rebuttals: [] })
    if (round === end) break
    const next = { round: round + 1 }
    const error = await answer(next)
    if (error) return failed(t, pr, error)
    rounds.push(next)
  }
  return finish(r, t, pr, branch, rounds, false, questions, history)
}

async function runRepo(r) {
  const t = r.tickets[0]
  if (r.tickets.length > 1) log(`${r.repo}: running #${t.number} only; the lead merges between runs, so later tickets wait`)
  const res = await runTicket(r, t)
  log(`${r.repo}#${t.number}: ${res.approved ? 'approved, ready to merge' : res.output ?? 'not approved'}`)
  return res
}

return parallel(args.repos.map((r) => () => runRepo(r)))
