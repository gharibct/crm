from pydantic import BaseModel, Field, model_validator

# Same order of magnitude as the biggest list a screen can page through; narrow the filters beyond it.
MAX_EXPORT_ROWS = 20_000
MAX_EXPORT_COLUMNS = 60


class ExportColumn(BaseModel):
    header: str = Field(min_length=1, max_length=120)
    money: bool = False


class GridExport(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    subtitle: str | None = Field(default=None, max_length=500)
    columns: list[ExportColumn] = Field(min_length=1, max_length=MAX_EXPORT_COLUMNS)
    rows: list[list[str | int | float | bool | None]] = Field(max_length=MAX_EXPORT_ROWS)

    @model_validator(mode="after")
    def _rows_match_columns(self):
        if any(len(r) != len(self.columns) for r in self.rows):
            raise ValueError("Every row needs one value per column.")
        return self
