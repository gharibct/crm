"""Ask CRMpulse, the AI assistant (docs/AI_ASSISTANT.md).

The LLM only routes: it picks one question type from the catalog and fills its parameters (words). The backend
validates them, resolves names to ids inside the caller's visibility, runs an existing service with the caller's Scope
and builds a fixed answer. No CRM data is ever sent to the LLM."""
