# **General Development Principles**

## **File and Module Organization**

- Prefer editing existing files over creating new ones
- Follow existing naming conventions and patterns
- One primary class or function group per file
- Mirror test structure to match source code organization

## **Testing Requirements**

- Write comprehensive tests for all new functionality
- Ensure tests cover edge cases and error conditions
- Test files should mirror the structure of the source code
- All tests must pass before considering work complete
- Tests should not call the application as a subprocess. 

## **Security Best Practices**

- Never introduce code that exposes or logs secrets and keys
- Never commit secrets or keys to repositories
- Always follow security best practices for the language/framework

## **Dependencies and Libraries**

- Never assume a library is available - always check existing usage first
- Look at neighboring files or package configuration files (package.json, requirements.txt, etc.)
- Follow existing patterns for framework and library usage
- When creating new components, examine existing similar components first

## **Code Style Consistency**

- Mimic existing code style and conventions
- Use existing libraries and utilities already in the codebase
- Follow existing patterns for naming, structure, and organization
- Maintain consistency with the project's established architecture

## **Error Handling and Robustness**

- Handle edge cases and error conditions appropriately
- Use proper error handling patterns for the language/framework
- Ensure code fails gracefully with meaningful error messages
- Validate inputs and handle unexpected conditions

## **Shell**

- Jon's terminal has the GNU tools first on the `PATH`; scripts and non-interactive shells get the macOS ones
- Shared scripts don't rely on GNU-only options, or call the GNU tool by its full path

These standards apply to all development work unless explicitly overridden by project-specific guidelines in a repository's own rules file.
