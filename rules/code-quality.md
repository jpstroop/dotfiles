# **🚨 CRITICAL Code Quality Standards**

**These standards MUST be followed in every development session. Read this section at the start of every conversation.**

## **1. Test-Driven Quality Assurance**

- **Failing tests are NEVER acceptable** - All tests must pass before work is considered complete
- If a test becomes problematic or irrelevant, communicate this immediately rather than ignoring it
- Do not stop work until ALL tests are passing - no exceptions

## **2. Import Style Requirements**

- **Always use specific imports**: `from module import function` - never `import module`
- **ONE import per line**: Never combine multiple imports on a single line
- **Correct examples:**

```python
# Specific imports - GOOD (ONE IMPORT PER LINE)
from os import getpid
from os import unlink
from os import rmdir
from os.path import join
from pickle import dump
from pickle import load
from tempfile import NamedTemporaryFile
from time import time
from logging import getLogger
from logging import basicConfig
from logging import INFO
from csv import writer
from csv import reader
from csv import DictReader
from re import sub
from re import search
from pytest import fixture
```

- **Wrong examples:**

```python
# General imports - AVOID
import os
import pickle
import time
# Multiple imports per line - AVOID  
from csv import writer, reader, DictReader
```

- **Rationale**: Explicit dependencies, reduced namespace pollution, better IDE support

## **3. Type Safety Requirements**

- **All code must be fully typed** - no `Any` types or missing type annotations
- **NEVER use `Any` type** - find the proper specific type instead
- **NEVER use `Optional[Any]`** - this is especially problematic
- **NEVER use `# type: ignore` comments** - fix the type issue properly instead
- Function parameters, return values, and class attributes must have explicit type hints
- Use proper generic types (`List[str]`, `Dict[str, int]`, etc.) instead of bare collections
- Examples: `def process_data(records: List[str]) -> Dict[str, int]:`
- **JSON Exception**: For inherently dynamic JSON data, use these specific types:
  ```python
  # JSON Type Usage Guide:
  # - JSONDict: When you KNOW it's a dict with string keys (e.g., loaded config files, JSON records)
  # - JSONList: When you KNOW it's a list (e.g., array of records, list of values)
  # - JSONType: When it could be either or you're accessing nested data
  # - NEVER use Any - it's not allowed in our codebase

  # Define a generic type for JSON data
  type JSONPrimitive = Union[str, int, float, bool, None]
  type JSONType = Union[Dict[str, JSONType], List[JSONType], JSONPrimitive]

  # "Wrapper" types that at least give a hint at the outermost structure
  type JSONDict = Dict[str, JSONType]
  type JSONList = List[JSONType]
  
  # Use TypedDict for known JSON structures:
  class ConfigSection(TypedDict):
      setting_name: str
      setting_value: int
      enabled: bool
  ```
- Always prefer TypedDict for JSON with known structure over generic Dict[str, Any]

## **4. Architecture Standards**

- **One class or related function group per module/file** - strictly enforced
- Exception: Private classes (i.e. classes only used by the other classe(s) in the file)
- Files should generally not be more that ~500 lines
- Follow existing package structure exactly
- Monitor for potential structural improvements but discuss before major changes

## **5. Performance Priority**

- **Performance over readability** - choose the most efficient implementation
- **Memory efficiency critical**: Use static methods and dataclasses wherever possible; use `__slots__` in exteme cases. 
- **Processing efficiency critical**: Profile and optimize algorithms, prefer faster approaches
- Examples: `@staticmethod`, `@dataclass`, `__slots__ = ('field1', 'field2')`

## **6. Backward Compatibility Policy**

- **NEVER consider backward compatibility** until major release milestone (tracked in pyproject.toml)
- Make breaking changes immediately when they improve functionality
- No compatibility layers, wrapper methods, or deprecated function support
- **IMPLEMENTATION RULES:**
  - **NEVER** add property wrappers to convert None to empty strings
  - **NEVER** add static methods for "backward compatibility with tests"
  - **CACHE INCOMPATIBILITY**: When data structures change, clear cache completely (`--force-refresh` or delete caches)
  - **BREAKING CHANGES**: Make them immediately - don't support old and new formats simultaneously

## **7. Documentation Standards**

- **All documentation must stay current** - update immediately when making changes
- **Docstrings required** for all public functions, classes, and methods
- **File documentation placement** follows existing project structure
- **Processing pipeline documentation** - If a project has a processing pipeline document (e.g., PROCESSING_PIPELINE.md), it MUST be updated when any processing logic changes
- **Critical documentation files** marked as "source of truth" must be the first priority for updates

## **8. Code Comments Policy**

- Code should be self-documenting through clear naming and structure
- Focus on writing clean, readable code rather than explaining unclear code

**Failure to follow these standards will result in immediate work stoppage until corrected.**
