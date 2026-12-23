export const meta = {
  name: 'ticket-loop',
  description: 'Engineer writes each ticket, the documentation writer updates its docs, an independent reviewer approves both, then the lead merges; one ticket per repo per run, repos side by side. A ticket\'s base names the feature branch its pull request goes into (main when left out): use one when a ticket needs several pull requests and the steps between them would leave main half done. A first step chooses the engineer and the command it checks its work with from the ticket and the repo, and stops the run when it can\'t tell. To choose them yourself, give engineer and gates on a repo, or on a ticket to override the repo\'s: with both the step is skipped, with one it settles the other',
  whenToUse: 'Working through GitHub issues one pull request per ticket, with an engineer chosen to suit the ticket writing the code, documentation-writer the docs, and code-reviewer approving before any merge',
  phases: [
    { title: 'Choose', detail: 'picks the engineer and the command it checks its work with, unless both are given or the ticket is docs-only' },
    { title: 'Write', detail: 'the engineer implements the ticket and opens a PR' },
    { title: 'Document', detail: 'documentation-writer updates the README, guides and in-app help when the change calls for it, or writes a docs-only ticket' },
    { title: 'Review', detail: 'code-reviewer sees only the ticket and the diff' },
    { title: 'Fix', detail: 'the engineer answers findings on code, the documentation writer findings on docs' },
  ],
}

// args: {
//   repos: [{ repo: 'dovetail_designer', dir: '/abs/path',
//     engineer?: 'python-engineer',  // the profile that writes and fixes the code
//     gates?: 'pdm run gates',       // the command it checks its work with; the Choose step settles whichever of the two is left out
//     tickets: [{ number: 25, docsOnly?: true, notes?: '...', decisions?: '...',
//     engineer?, gates?,  // each overrides the repo's; from the last result of a PR left open, they skip Choose
//     // docsOnly skips Choose too, unless the reviewer has findings on code; its writer runs gates, or the project's own full check
//     part?: true,    // one of a series of pull requests on the ticket, and not the last: it ends "Part of #N."; notes say which part
//     base?: 'name',  // the feature branch the pull request goes into; main when left out
//     pr?: 43, branch?: 'name', history?: [...] }] }],   // to go on with a PR left open: all three from its last result
//   maxRounds?: 3,
//   scratch: '/abs/scratch/dir',
// }
// Returns one result per repo: { repo, dir, ticket, base, engineer, gates, pr, branch, approved, failed, split, questions, history, logEntry }.
// engineer and gates are the ones given or chosen, or null when neither happened; null passed back counts as left out.
// failed says what stopped the run, or is null; split holds the pull requests the engineer proposes instead of one, if any.

const JAVASCRIPT_ENGINEER = 'javascript-engineer'

const isNumber = (value) => Number.isInteger(value) && value > 0
const isText = (value) => typeof value === 'string' && value.trim() !== ''
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isBranch = (value) => typeof value === 'string' && /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/.test(value)

/** Says what in value doesn't match the schema, one of those below; at is the path to value. */
function mismatches(schema, value, at) {
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${at} must be ${schema.enum.join(' or ')}`]
  switch (schema.type) {
    case 'string':
      return typeof value === 'string' ? [] : [`${at} must be text`]
    case 'integer':
      return Number.isInteger(value) && value >= schema.minimum ? [] : [`${at} must be a whole number, ${schema.minimum} or above`]
    case 'array':
      return Array.isArray(value) ? value.flatMap((item, i) => mismatches(schema.items, item, `${at}[${i}]`)) : [`${at} must be a list`]
    case 'object':
      if (!isRecord(value)) return [`${at} must be an object`]
      return Object.entries(schema.properties).flatMap(([name, property]) => {
        if (value[name] !== undefined) return mismatches(property, value[name], `${at}.${name}`)
        return schema.required.includes(name) ? [`${at}.${name} is missing`] : []
      })
    default:
      throw new Error(`No check for the schema type ${schema.type}`)
  }
}

function entryProblems(entry, at) {
  const problems = mismatches(HISTORY_ENTRY, entry, at)
  if (problems.length) return problems
  if (entry.round === 0 && entry.findings.length) return [`${at} is round 0, before any review, but has findings`]
  if (entry.round > 0 && !entry.findings.length) return [`${at} is round ${entry.round} but has no findings`]
  return []
}

function choiceProblems(value, at) {
  return ['engineer', 'gates']
    .filter((name) => value[name] != null && !isText(value[name]))
    .map((name) => `${at} has ${name} that is empty or not text`)
}

function checkArgs(a) {
  const problems = []
  const repos = Array.isArray(a?.repos) ? a.repos : []
  if (!repos.length) problems.push('repos is missing or empty')
  if (!a?.scratch) problems.push('scratch is missing')
  if (a?.maxRounds != null && !isNumber(a.maxRounds))
    problems.push('maxRounds must be a whole number above 0')
  const seen = new Set()
  for (const r of repos) {
    const name = r?.repo
    if (!isText(name) || !isText(r.dir)) {
      problems.push('each of repos needs repo and dir, as text')
      continue
    }
    if (seen.has(name.toLowerCase())) problems.push(`${name} is listed twice; give it once with all its tickets`)
    seen.add(name.toLowerCase())
    problems.push(...choiceProblems(r, name))
    if (!Array.isArray(r.tickets) || !r.tickets.length) problems.push(`${name} has no tickets`)
    else
      for (const t of r.tickets) {
        if (isNumber(t?.number)) problems.push(...choiceProblems(t, `${name}#${t.number}`))
        if (!isNumber(t?.number)) problems.push(`${name} has a ticket without a number above 0`)
        else if (t.pr != null && !isNumber(t.pr)) problems.push(`${name}#${t.number} has a pr that isn't a number above 0`)
        else if (t.base != null && !isBranch(t.base)) problems.push(`${name}#${t.number} has a base that isn't a branch name`)
        else if (t.history != null && !Array.isArray(t.history)) problems.push(`${name}#${t.number} has a history that isn't a list`)
        else if (t.pr && !t.branch) problems.push(`${name}#${t.number} has a pr without its branch`)
        else if (!t.pr && (t.branch || t.history?.length)) problems.push(`${name}#${t.number} has a branch or history without its pr`)
        else
          (t.history ?? []).forEach((entry, i) =>
            problems.push(...entryProblems(entry, `history[${i}]`).map((problem) => `${name}#${t.number}: ${problem}`)),
          )
      }
  }
  if (problems.length) throw new Error(`Bad arguments: ${problems.join('; ')}`)
}

const CHOICE_SCHEMA = {
  type: 'object',
  properties: {
    settled: { type: 'boolean', description: 'False when any of it can\'t be told' },
    engineer: { type: 'string', description: 'The name of the engineer profile, such as python-engineer; leave out when it can\'t be told' },
    gates: { type: 'string', description: 'The command alone, as typed in a shell: the single full-check script with nothing added, or without one what CI or the README runs, but never the slower suites that run separately; leave out when none is found' },
    reason: { type: 'string', description: 'One line on why, or on what can\'t be told' },
  },
  required: ['settled', 'reason'],
}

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
    pr: { type: 'number', description: 'The pull request opened; leave out only when proposing a split' },
    branch: { type: 'string', description: 'Its branch; always given with pr' },
    summary: { type: 'string' },
    docs: DOCS_NEEDED,
    split: {
      type: 'array',
      description: 'The pull requests or tickets proposed instead of one pull request, in order; empty when one was opened',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, scope: { type: 'string' } },
        required: ['title', 'scope'],
      },
    },
  },
  required: ['summary', 'docs', 'split'],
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

const FINDINGS = {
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
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['APPROVE', 'CHANGES_REQUESTED'] },
    summary: { type: 'string' },
    findings: FINDINGS,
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

/** One entry of a result's history. Round 0 holds only the documents to update before the first review. */
const HISTORY_ENTRY = {
  type: 'object',
  properties: {
    round: { type: 'integer', minimum: 0 },
    findings: FINDINGS,
    rebuttals: REBUTTALS,
    docs: DOCS_NEEDED,
    fixed: { type: 'boolean', enum: [true] },
    documented: { type: 'boolean', enum: [true] },
  },
  required: ['round', 'findings', 'rebuttals'],
}

checkArgs(args)

const MAX_ROUNDS = args.maxRounds ?? 3
const OWNER = 'jpstroop'

/** The parts of an engineer's rules that differ by language; other engineers follow their own profile on comments. */
const JAVASCRIPT_RULES = {
  exemptions: ' A comment from the lint work may list exemptions in eslint.config.js that this ticket should remove; remove them.',
  comments: '; comments TSDoc only (plus Whelan citations and INTERPRETATION markers where the project uses them)',
  browserTests:
    '\n- If package.json has an e2e script, run npm run build and npx playwright test --project=chrome --project=firefox before finishing.',
  docComments: 'TSDoc',
}
const OTHER_RULES = { exemptions: '', comments: '', browserTests: '', docComments: 'Doc comments' }

function rules({ t, engineer, gates }) {
  const only = engineer === JAVASCRIPT_ENGINEER ? JAVASCRIPT_RULES : OTHER_RULES
  return `Process (strict):
- Read the ticket and its comments with gh.${only.exemptions}
- Unless the ticket says otherwise, the change preserves behavior: what users see, outputs, drawings, print, names and codes, and the saved document format must not change. Where the ticket proposes something that would change those or the words the tool uses, leave that part out and say so.
- Before coding, list how the change could go wrong and make sure a test covers each; write those tests first where coverage doesn't already pin the behavior. Validate values from files, storage or URLs where they enter, and order writes so a failure at any step leaves things consistent.
- Run ${gates} on its own and check it passed before each commit; never chain a commit after a piped gate run.
- Small logical commits staged by explicit path; ${t.part ? `each body names the ticket ("Part of #${t.number}."), never "Closes"` : `each body names the ticket ("Part of #${t.number}."), the last "Closes #${t.number}."`}. No mentions of AI, Claude, agents, sessions or local docs anywhere; no Co-Authored-By or "Generated with" lines${only.comments}.${only.browserTests}
- Never force-push, rewrite history, bump the version or merge. Never touch untracked designs/ or renders/ folders, and don't edit .claude/.
- Leave the prose of the README, guides and in-app Help to the documentation writer, who works on the branch after you. Return each one the change makes wrong or incomplete in docs, with the facts that changed (names, defaults, behavior), and none for a change no reader would notice. ${only.docComments}, --help text, labels and messages are yours, as is any local spec.
- Re-read your full diff against the ticket and these points before finishing.`
}

const baseOf = (t) => t.base ?? 'main'
const featureOf = (t) => (baseOf(t) === 'main' ? null : t.base)

const docsCheck = (gates) =>
  gates ? `Run ${gates} on its own, if the project has it,` : "Run the project's own full check on its own, if it has one,"

const docsRules = ({ t, gates }) => `Process (strict):
- Read the ticket and its comments with gh, then the change itself (git diff ${baseOf(t)}...HEAD). Check each fact in the code or by running it, not from the ticket or the engineer's account.
- Change only documents and the words of in-app help, with any test that quotes those words. Report anything else that needs changing.
- ${docsCheck(gates)} and check it passed before each commit.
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

function docsText(docs) {
  return docs.map((d) => `- ${d.file}: ${d.facts}`).join('\n')
}

async function ask(who, prompt, opts) {
  const answer = await agent(prompt, opts)
  if (!answer) throw new Error(`${who} died without an answer`)
  return answer
}

function start(t) {
  const series = t.part
    ? ' This pull request is one of a series on the ticket and not the last: do only its part, leave the ticket open, and say in the body which part it is. It must ship on its own.'
    : ''
  const feature = featureOf(t)
  const from = feature
    ? `Start from an up-to-date ${feature}, the feature branch this ticket's pull requests go into, on a new branch (git fetch origin && git switch ${feature} && git pull --ff-only && git switch -c <short-name>).`
    : 'Start from an up-to-date main on a new branch (git switch main && git pull --ff-only && git switch -c <short-name>).'
  return `${from}${series} ${t.notes ?? ''}`
}

function opening(t) {
  const last = t.part ? `Part of #${t.number}.` : `Closes #${t.number}.`
  const feature = featureOf(t)
  const create = feature ? `a PR into ${feature} with gh pr create --base ${feature}` : 'a PR with gh pr create'
  return `When done, push the branch and open ${create}: the title is a short imperative subject and the body a brief why in the owner's plain voice ending "${last}" (squash merges make them the commit on ${baseOf(t)}).`
}

function choose({ r, t, engineer, gates }, findings) {
  const given = [
    engineer && `The engineer is already given: ${engineer}. Keep it, whatever the ticket touches, and settle only the command.`,
    gates && `The command is already given: ${gates}. Keep it, and settle only the engineer.`,
    t.notes && `Notes for whoever does the work, which may say what part of the ticket it is:\n${t.notes}`,
    findings.length &&
      `The ticket is for documentation, but the independent reviewer has these findings on code. Choose for the work of fixing them:\n${findingsText(findings)}`,
  ].filter(Boolean)
  return ask(
    'the step that chooses the engineer',
    `Choose who does GitHub issue ${OWNER}/${r.repo}#${t.number} in ${r.dir}: the engineer, and the command that engineer checks the work with. Only read: change no file, branch, ticket or setting, and don't start the work or run the command.

- Read the ticket and its comments with gh, the repository's own files (package.json, pyproject.toml, CI, README) and the installed engineer profiles, the *-engineer.md files in ~/.claude/agents.
- The engineer is the profile that fits what the ticket touches, not only what the repository holds.
- The command is the repository's own full check for that work, and runs before every commit. When the repository has a single script for its full check, such as npm run gates or pdm run gates, the command is exactly that script, with nothing added. Only without such a script does the command come from what its CI or README runs. Never add slower suites that run separately, such as browser or integration tests, even when CI or the repository's rules run them too.
- Don't guess or fall back to a default. When the ticket needs two languages' engineers, no profile fits or no check can be found, return settled as false and say which.${given.map((text) => `\n\n${text}`).join('')}${decided(t)}

Return the engineer, the command and one line on why.`,
    { label: `Choose ${r.repo}#${t.number}`, phase: 'Choose', effort: 'low', schema: CHOICE_SCHEMA },
  )
}

// Settles whichever of the engineer and gates wasn't given, or stops the run.
async function settle(run, findings = []) {
  if (run.engineer && run.gates) return
  const { settled, engineer, gates, reason } = await choose(run, findings)
  const choice = { engineer: run.engineer ?? engineer, gates: run.gates ?? gates, reason }
  if (!settled && isText(reason)) throw new Error(`the engineer and its check can't be settled: ${reason.replace(/\.$/, '')}`)
  const missing = ['engineer', 'gates', 'reason'].filter((name) => !isText(choice[name]))
  if (missing.length) throw new Error(`the choice of engineer came back without ${missing.join(' or ')}`)
  Object.assign(run, choice)
  log(`${run.r.repo}#${run.t.number}: ${choiceText(run)}`)
}

function choiceText({ engineer, gates, reason }) {
  return `${engineer} chosen, checking with ${gates}: ${reason}`
}

function write(run) {
  const { r, t, engineer } = run
  return ask(
    'the engineer',
    `Implement GitHub issue ${OWNER}/${r.repo}#${t.number} in ${r.dir}. ${start(t)}

Estimate the change before starting. If it would pass about 600 changed lines of source, not counting tests, fixtures and docs, and can be divided, change nothing and open no pull request: return the proposed split, each piece able to ship on its own, and say in the summary whether the pieces are a series of pull requests on this ticket or separate tickets. If it can't be divided, go ahead and say why in the pull request.

${rules(run)}${decided(t)}

${opening(t)} Return the PR number with its branch, and a short summary.`,
    { label: `Write ${r.repo}#${t.number}`, phase: 'Write', agentType: engineer, schema: PR_SCHEMA },
  )
}

function writeDocs(run) {
  const { r, t } = run
  return ask(
    'the documentation writer',
    `Write the documentation GitHub issue ${OWNER}/${r.repo}#${t.number} asks for, in ${r.dir}. ${start(t)}

${docsRules(run)}${decided(t)}

${opening(t)} Return the PR number, the branch, a short summary and any questions.`,
    { label: `Document ${r.repo}#${t.number}`, phase: 'Document', agentType: 'documentation-writer', schema: DOCS_PR_SCHEMA },
  )
}

function updateDocs(run, round, docs, findings) {
  const { r, t, pr, branch } = run
  const asked = [
    docs.length && `The engineer says the change affects these documents; confirm each, and look for others:\n${docsText(docs)}`,
    findings.length &&
      `The independent reviewer has these findings on the documentation. Fix each, or rebut it with concrete evidence. Accuracy is the reviewer's call; tone and style are yours:\n${findingsText(findings)}`,
  ].filter(Boolean)
  return ask(
    'the documentation writer',
    `Update the documentation for ${OWNER}/${r.repo}#${pr} (ticket #${t.number}). In ${r.dir}, check out branch ${branch} (git switch ${branch} && git pull --ff-only). Keep to what this change makes wrong or incomplete.

${asked.join('\n\n')}

${docsRules(run)}${decided(t)}

Push with a normal push when done. If nothing needs changing, commit nothing and say why. Return a short summary, any rebuttals with their evidence, and any questions.`,
    {
      label: round ? `Fix docs ${r.repo}#${pr} r${round}` : `Document ${r.repo}#${pr}`,
      phase: round ? 'Fix' : 'Document',
      agentType: 'documentation-writer',
      schema: DOCS_SCHEMA,
    },
  )
}

function review({ r, t, pr, history }, round) {
  const reviewed = history.filter((h) => h.findings.length)
  const prior = reviewed.length
    ? `\n\nThis is round ${round}. Earlier rounds requested these changes, and the authors answered as follows; check each one, then review the whole diff fresh:\n${reviewed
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
  const series = t.part
    ? ` This pull request is one of a series on the ticket and not the last, so it ends "Part of #${t.number}." and its body says which part it does. Work left for a later pull request isn't a finding; anything that can't ship on its own is.`
    : ''
  const feature = featureOf(t)
  const into = feature ? ` It merges into the feature branch ${feature}, not main; review its diff against ${feature}.` : ''
  return ask(
    'the reviewer',
    `Review pull request ${OWNER}/${r.repo}#${pr} against its ticket, ${OWNER}/${r.repo}#${t.number} (gh issue view ${t.number} --repo ${OWNER}/${r.repo}; gh pr diff ${pr} --repo ${OWNER}/${r.repo}).${into}${series} The repository is ${r.dir}; its local CLAUDE.md holds the project rules. Don't modify that checkout; to run anything, clone under ${args.scratch}/${r.repo}-${pr}-r${round}/ and check out the PR there, and delete the clone when done. Unless the ticket says otherwise, nothing users see may change. Return APPROVE or CHANGES_REQUESTED with verified findings. Nits alone don't block approval; never approve with a blocking or should-fix finding open, and never request changes without a finding. Mark each finding's area: docs for the README, guides and in-app help text, code for everything else. On docs, inaccurate, missing or rule-breaking text can block; the documentation writer decides tone and style, so those are nits at most.${decided(t)}${prior}`,
    { label: `Review ${r.repo}#${pr} r${round}`, phase: 'Review', agentType: 'code-reviewer', schema: VERDICT_SCHEMA },
  )
}

function fix(run, round, findings) {
  const { r, t, pr, branch, engineer } = run
  return ask(
    'the engineer',
    `The independent reviewer returned CHANGES REQUESTED on ${OWNER}/${r.repo}#${pr} (ticket #${t.number}), round ${round}. In ${r.dir}, check out branch ${branch} (git switch ${branch} && git pull --ff-only), then fix each finding as new commits, or rebut it with concrete evidence (a command and its output, a test, a citation). Push with a normal push when done.

Findings:
${findingsText(findings)}

${rules(run)}${decided(t)}

Return a short summary of what you changed, any rebuttals with their evidence, and any documents these fixes affect.`,
    { label: `Fix ${r.repo}#${pr} r${round}`, phase: 'Fix', agentType: engineer, schema: FIX_SCHEMA },
  )
}

function logEntry(run, outcome) {
  const { r, t, pr, rounds, split, questions } = run
  const lines = [pr ? `\n## ${r.repo}#${pr} (ticket #${t.number})\n` : `\n## ${r.repo}, ticket #${t.number} (no pull request)\n`]
  if (run.reason) lines.push(`**Choice:** ${choiceText(run)}\n`)
  for (const x of rounds) {
    if (x.note) lines.push(`${x.note}\n`)
    if (x.engineer) lines.push(`**Engineer, round ${x.round}:** ${x.engineer}\n`)
    if (x.writer) lines.push(`**Documentation writer, round ${x.round}:** ${x.writer}\n`)
    if (x.rebuttals.length)
      lines.push(`**Rebuttals:** ${x.rebuttals.map((y) => `${y.finding}: ${y.evidence}`).join('; ')}\n`)
    if (x.verdict) {
      lines.push(`**Reviewer, round ${x.round}: ${x.verdict.verdict.replace('_', ' ')}.** ${x.verdict.summary}`)
      if (x.verdict.findings.length) lines.push(findingsText(x.verdict.findings))
      lines.push('')
    }
  }
  if (split.length) lines.push(`**Proposed split:**\n${split.map((s, i) => `${i + 1}. ${s.title}: ${s.scope}`).join('\n')}\n`)
  lines.push(`**${outcome}**\n`)
  if (questions.length) lines.push(`**Questions for Jon:**\n${questions.map((q) => `- ${q}`).join('\n')}\n`)
  return lines.join('\n')
}

function finish(run, { approved = false, failed = null, outcome }) {
  const { r, t, engineer, gates, pr, branch, split, questions, history } = run
  log(`${r.repo}#${t.number}: ${outcome}`)
  return { repo: r.repo, dir: r.dir, ticket: t.number, base: baseOf(t), engineer, gates, pr, branch, approved, failed, split, questions, history, logEntry: logEntry(run, outcome) }
}

// Answers what is still open in the last history entry, recording each answer there as it arrives.
// fixed and documented mark the findings answered; docs holds the documents still to update.
async function answer(run, next) {
  const { history, questions } = run
  const { round, findings, fixed, documented } = history[history.length - 1]
  const record = (rebuttals, marks) => {
    const last = history[history.length - 1]
    next.rebuttals.push(...rebuttals)
    history[history.length - 1] = { ...last, ...marks, rebuttals: [...last.rebuttals, ...rebuttals] }
  }
  const onCode = fixed ? [] : findings.filter((f) => f.area !== 'docs')
  if (onCode.length) {
    await settle(run, onCode)
    const f = await fix(run, round, onCode)
    next.engineer = f.summary
    record(f.rebuttals, { fixed: true, docs: f.docs })
  }
  const onDocs = documented ? [] : findings.filter((f) => f.area === 'docs')
  const docs = history[history.length - 1].docs ?? []
  if (onDocs.length || docs.length) {
    const d = await updateDocs(run, round, docs, onDocs)
    next.writer = d.summary
    questions.push(...d.questions)
    record(d.rebuttals, { documented: true, docs: [] })
  }
}

// Opens the pull request. Documents to update go in history as round 0, so a later run can pick them up.
async function open(run) {
  const { t, rounds, questions, history } = run
  const first = { round: 1, rebuttals: [] }
  rounds.push(first)
  const w = await (t.docsOnly ? writeDocs(run) : write(run))
  first[t.docsOnly ? 'writer' : 'engineer'] = w.summary
  run.pr = w.pr || null
  run.branch = w.branch || null
  run.split = w.split ?? []
  questions.push(...(w.questions ?? []))
  if (!run.pr && run.split.length) return
  if (w.docs?.length) history.push({ round: 0, findings: [], rebuttals: [], docs: w.docs })
  if (!run.pr) throw new Error(`${t.docsOnly ? 'the documentation writer' : 'the engineer'} returned no pull request`)
  if (!run.branch) throw new Error(`PR #${run.pr} came back without its branch`)
  if (run.split.length) throw new Error(`the engineer opened PR #${run.pr} and proposed a split as well`)
  if (history.length) await answer(run, first)
}

function ruling(v) {
  if (v.verdict !== 'APPROVE' || v.findings.every((f) => f.severity === 'nit')) return v
  return {
    ...v,
    verdict: 'CHANGES_REQUESTED',
    summary: `${v.summary} (Approved with a blocking or should-fix finding open, so taken as changes requested.)`,
  }
}

async function reviewUntilApproved(run) {
  const { r, t, rounds, history } = run
  if (!t.docsOnly) await settle(run)
  if (run.pr) {
    const last = history[history.length - 1]
    rounds.push({
      round: (last?.round ?? 0) + 1,
      rebuttals: [],
      note: last ? 'Continued from an earlier run.' : 'PR opened before this run.',
    })
    if (last) await answer(run, rounds[0])
  } else {
    await open(run)
    if (!run.pr) return { outcome: 'Too large for one pull request; a split is proposed and nothing was opened.' }
  }
  const end = rounds[0].round + MAX_ROUNDS - 1
  for (let round = rounds[0].round; ; round++) {
    const v = ruling(await review(run, round))
    rounds[rounds.length - 1].verdict = v
    log(`${r.repo}#${run.pr} round ${round}: ${v.verdict}`)
    if (v.verdict === 'APPROVE') return { approved: true, outcome: 'Approved; ready for the lead to merge once CI passes.' }
    if (!v.findings.length) throw new Error(`the reviewer requested changes in round ${round} without any findings`)
    history.push({ round, findings: v.findings, rebuttals: [] })
    if (round === end) return { outcome: `Not approved after ${round} rounds; left open for Jon.` }
    const next = { round: round + 1, rebuttals: [] }
    rounds.push(next)
    await answer(run, next)
  }
}

async function runTicket(r, t) {
  const run = {
    r,
    t,
    engineer: t.engineer ?? r.engineer ?? null,
    gates: t.gates ?? r.gates ?? null,
    pr: t.pr ?? null,
    branch: t.branch ?? null,
    split: [],
    rounds: [],
    questions: [],
    history: [...(t.history ?? [])],
  }
  try {
    return finish(run, await reviewUntilApproved(run))
  } catch (error) {
    return finish(run, { failed: error.message, outcome: `Stopped: ${error.message}.` })
  }
}

function runRepo(r) {
  const t = r.tickets[0]
  if (r.tickets.length > 1) log(`${r.repo}: running #${t.number} only; the lead merges between runs, so later tickets wait`)
  return runTicket(r, t)
}

return parallel(args.repos.map((r) => () => runRepo(r)))
