"""The draft: what the user (through the model) gave, and what the server made of it. Stored as JSON on the
conversation. `fields` and `choices` are the input; everything below them is recomputed by validate.evaluate()."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel

from app.schemas.agents import Choice, Missing, Question, Record, Row
from app.schemas.enums import DraftEntity, DraftItemStatus

MAX_ITEMS = 10
ITEM_REF = "item:"  # payload value "item:<key>": the id of another draft item, known once that one is saved

__all__ = ["Choice", "Draft", "DraftItem", "Missing", "Question", "Record", "Row"]


class DraftItem(BaseModel):
    key: str
    entity: DraftEntity
    depends_on: str | None = None
    sent_at: datetime | None = None  # when the user wrote it: the default activity / effective date
    fields: dict[str, str | int | float | bool] = {}
    choices: dict[str, str] = {}  # field -> option id, from /choose; re-checked on every evaluation

    status: DraftItemStatus = DraftItemStatus.INCOMPLETE
    title: str = ""
    rows: list[Row] = []
    missing: list[Missing] = []
    questions: list[Question] = []
    problems: list[str] = []
    warnings: list[str] = []
    payload: dict[str, Any] = {}  # the service payload (ids): the commit, and the prefilled form
    record: Record | None = None

    def clear_results(self) -> None:
        self.status, self.title = DraftItemStatus.INCOMPLETE, ""
        self.rows, self.missing, self.questions, self.problems, self.warnings = [], [], [], [], []
        self.payload = {}

    @property
    def open(self) -> bool:
        return self.record is None


class Draft(BaseModel):
    items: list[DraftItem] = []
    # Where "Create from text" was pressed: {"account": code, "opportunity": code}. A default, not a limit.
    context: dict[str, str] = {}
    message: str | None = None  # the agent's last words (2-3 sentences)

    def get(self, key: str) -> DraftItem | None:
        return next((i for i in self.items if i.key == key), None)

    @property
    def open_items(self) -> list[DraftItem]:
        return [i for i in self.items if i.open]

    @property
    def complete(self) -> bool:
        """Everything left can be saved, now or once the new account is approved."""
        left = self.open_items
        return bool(left) and all(i.status != DraftItemStatus.INCOMPLETE for i in left)

    @property
    def ready(self) -> bool:
        """Something can be saved now."""
        return self.complete and any(i.status == DraftItemStatus.READY for i in self.open_items)
