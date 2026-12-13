"""Outcomes that end a question early. They are not HTTP errors: the engine turns each into a 200 answer."""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Option:
    id: str
    label: str
    sub: str | None = None


class Clarify(Exception):
    """A parameter needs the user's choice (ambiguous or unknown name, a year that isn't configured). The choice comes
    back through /run as choices[param] = option id, and is re-checked there."""

    def __init__(self, param: str, prompt: str, options: list[Option]):
        super().__init__(prompt)
        self.param = param
        self.prompt = prompt
        self.options = options


@dataclass
class NoData(Exception):
    """Nothing matches the filters; the answer says so with the filters."""

    message: str
    filters: list = field(default_factory=list)
