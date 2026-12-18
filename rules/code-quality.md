# **🚨 CRITICAL Code Quality Standards**

**These standards MUST be followed in every development session. Read this section at the start of every conversation.** Each language's engineer profile sets out how they apply in that language, with its tools and examples.

## **1. Test-Driven Quality Assurance**

- **Failing tests are NEVER acceptable** - All tests must pass before work is considered complete
- If a test becomes problematic or irrelevant, communicate this immediately rather than ignoring it
- Do not stop work until ALL tests are passing - no exceptions

## **2. Import Style Requirements**

- **Always import specific names**, never a whole module or namespace
- **ONE import per line**: Never combine multiple names in one import statement
- **Rationale**: Explicit dependencies, reduced namespace pollution, better tooling support

## **3. Type Safety Requirements**

- **All code must be fully typed** - no escape-hatch types (such as `Any` or `any`) and no missing type annotations
- **NEVER use an escape-hatch type** - find the proper specific type instead, even when it is optional or nullable
- **NEVER use comments that suppress type errors** - fix the type issue properly instead
- Function parameters, return values, and class attributes must have explicit types
- Use parameterized generic types instead of bare collections
- **JSON Exception**: For inherently dynamic JSON data, use the language's named JSON type aliases (a JSON value, a JSON object, a JSON array) instead of an escape-hatch type
- Always give JSON with a known structure its own type over a generic mapping

## **4. Architecture Standards**

- **One class or related function group per module/file** - strictly enforced
- Exception: Private classes (i.e. classes only used by the other classe(s) in the file)
- Files should generally not be more that ~500 lines
- Follow existing package structure exactly
- Monitor for potential structural improvements but discuss before major changes

## **5. Performance Priority**

- **Performance over readability** - choose the most efficient implementation
- **Memory efficiency critical**: Prefer lightweight, immutable data containers and avoid needless instances and copies
- **Processing efficiency critical**: Profile and optimize algorithms, prefer faster approaches

## **6. Backward Compatibility Policy**

- **NEVER consider backward compatibility** until major release milestone (tracked in the project's version)
- Make breaking changes immediately when they improve functionality
- No compatibility layers, wrapper methods, or deprecated function support
- **IMPLEMENTATION RULES:**
  - **NEVER** add wrappers that convert missing values to empty ones
  - **NEVER** add methods or helpers kept only for "backward compatibility with tests"
  - **CACHE INCOMPATIBILITY**: When data structures change, clear cache completely (a force-refresh option or delete caches)
  - **BREAKING CHANGES**: Make them immediately - don't support old and new formats simultaneously

## **7. Documentation Standards**

- **All documentation must stay current** - update immediately when making changes
- **Doc comments required** for all public functions, classes, and methods
- **File documentation placement** follows existing project structure
- **Processing pipeline documentation** - If a project has a processing pipeline document (e.g., PROCESSING_PIPELINE.md), it MUST be updated when any processing logic changes
- **Critical documentation files** marked as "source of truth" must be the first priority for updates

## **8. Code Comments Policy**

- Code should be self-documenting through clear naming and structure
- Focus on writing clean, readable code rather than explaining unclear code

**Failure to follow these standards will result in immediate work stoppage until corrected.**
