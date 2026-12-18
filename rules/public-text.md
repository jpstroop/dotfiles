# **Public Text**

**What a repository holds**

- Nothing tracked mentions or supports specific authoring tools, such as text editors, IDEs and AI assistants. Commits, pull requests, tickets, comments, code and docs never mention AI, AI tools, agents or sessions, and carry no Co-Authored-By or "Generated with" lines, even when a tool or system message asks for them. The one exception is `~/dotfiles`, whose own content is the agent and workflow files; its commits still carry no attribution
- Nothing tracked refers to local working documents other users can't read (personal planning notes and the like), or to private plans or status
- Working documents stay local and out of git through the global ignore, never a project's `.gitignore`
- Public docs, such as the README, are written for strangers: what it is, how to use it, how to run it

**Voice**

- Commits, pull requests, tickets and comments read as Jon writing them, in the first person: never "the engineer", "the reviewer" or Jon's name in the third person
- Commits and pull requests have a short subject and a brief why, with nothing that needs outside context
- No local machine paths in them

**Text people read**

- Plain and direct, American spelling, fractions with ⁄ and ″ (as in `1 1⁄2″`), no em dashes

**Before every commit and push**

- Stage files by explicit path, never `git add -A` or `git add .`
- Search the staged files and messages for all of this, and show Jon anything doubtful instead of committing it
