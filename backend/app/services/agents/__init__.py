"""AI agents (docs/AI_AGENTS.md). The only package that may import pydantic_ai."""

import os

# Not settings of ours: PydanticAI asks PyPI for a newer version once a day and prints a banner. A CRM server contacts
# nobody but the configured model server. Set here because every module that uses the library is below this package.
os.environ["PYDANTIC_AI_NO_VERSION_CHECK"] = "1"
os.environ["PYDANTIC_AI_NO_BANNER"] = "1"
