"""Claude connector (docs/MCP_SERVER.md): consent page, Connected apps, the Administration card and
the inputs of the record tools (the question tools use the Ask CRMpulse params models, services/assistant/params.py)."""

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.schemas.enums import FunnelCode
from app.services.assistant.params import LeadStatusParam, Period, Strict


class ConsentRead(BaseModel):
    """What the consent page shows for a pending authorization request."""

    client_name: str | None  # what the client calls itself: shown, never trusted (the redirect host is what counts)
    redirect_host: str
    local: bool  # a program on the user's own computer (loopback redirect), not claude.ai
    user_name: str  # who is signed in (never the Work as user): the connector acts as this person
    environment_label: str
    blocked_code: str | None = None  # MCP_OFF | MCP_NO_PERMISSION
    blocked_message: str | None = None


class ConsentIn(BaseModel):
    req: str
    approve: bool


class ConsentResult(BaseModel):
    redirect: str


class McpGrantRead(BaseModel):
    id: UUID
    client_name: str
    connected_at: datetime
    last_used_at: datetime | None


class McpAdminRead(BaseModel):
    server_enabled: bool  # MCP_ENABLED on the server
    connector_url: str
    environment_label: str
    mcp_enabled: bool  # the Administration switch
    active_connections: int


class McpAdminUpdate(BaseModel):
    mcp_enabled: bool


class McpRevokeAllRead(BaseModel):
    revoked: int


# --- record tool inputs (section 8.1) --------------------------------------------------------------------------------
# Unknown arguments are refused, so a filter Claude invents is an error and never silently ignored.


class OpportunityStateParam(StrEnum):
    OPEN = "open"
    WON = "won"
    LOST = "lost"
    HOLD = "hold"
    ANY = "any"


class OpportunitySortParam(StrEnum):
    VALUE = "value"
    CLOSE_DATE = "close_date"


_ACCOUNT = "Account (customer) name or code."
_OWNER = "'me' or a person's name. Leave out for every record the user can see."
_LIMIT = "Rows to return (capped by the server)."
_OFFSET = "Rows to skip: pass next_offset from the previous call to get the next page."


class NoParams(Strict):
    pass


class SearchAccountsParams(Strict):
    query: str = Field(min_length=1, max_length=200, description="Part of the account's name or code.")
    limit: int = Field(default=10, ge=1, le=20, description="Rows to return, at most 20.")


class ListOpportunitiesParams(Strict):
    account: str | None = Field(default=None, description=_ACCOUNT)
    owner: str | None = Field(default=None, description=_OWNER)
    state: OpportunityStateParam = Field(default=OpportunityStateParam.OPEN, description=(
        "open (default; not closed and not on hold), won, lost, hold or any."))
    close_period: Period | None = Field(default=None, description=(
        "Closing in this period: the actual close date of won / lost deals, the expected one of the others. Leave out "
        "for any date."))
    funnel: FunnelCode | None = Field(default=None, description=(
        "Funnel level of the stage: L1 = commit, L2 = best case, L3 = pipeline; L0 / L0-X are won deals."))
    min_value: float | None = Field(default=None, ge=0, description="Smallest deal value, in USD.")
    sort: OpportunitySortParam = Field(default=OpportunitySortParam.VALUE, description=(
        "value = largest first; close_date = next to close first (won / lost: latest closed first)."))
    limit: int = Field(default=20, ge=1, description=_LIMIT)
    offset: int = Field(default=0, ge=0, description=_OFFSET)


class _ByCodeOrId(Strict):
    code: str | None = Field(default=None, description="The record's code, as the list tools return it.")
    id: UUID | None = Field(default=None, description="The record's id, as the list tools return it.")


class GetOpportunityParams(_ByCodeOrId):
    @model_validator(mode="after")
    def _one(self):
        if (self.code is None) == (self.id is None):
            raise ValueError("Give either code or id.")
        return self


class GetAccountParams(_ByCodeOrId):
    name: str | None = Field(default=None, description="The exact account name (use search_accounts to find it).")

    @model_validator(mode="after")
    def _one(self):
        if sum(v is not None for v in (self.code, self.id, self.name)) != 1:
            raise ValueError("Give one of code, id or name.")
        return self


class ListLeadsParams(Strict):
    owner: str | None = Field(default=None, description=_OWNER)
    status: LeadStatusParam = Field(default=LeadStatusParam.OPEN, description="open (default), converted, disqualified or any.")
    source: str | None = Field(default=None, description="Lead source name, from get_reference_data.")
    created_period: Period | None = Field(default=None, description="Created in this period. Leave out for any date.")
    limit: int = Field(default=20, ge=1, description=_LIMIT)
    offset: int = Field(default=0, ge=0, description=_OFFSET)


class ListActivitiesParams(Strict):
    account: str | None = Field(default=None, description=_ACCOUNT)
    opportunity: str | None = Field(default=None, description="Opportunity code or id.")
    owner: str | None = Field(default=None, description=_OWNER)
    period: Period | None = Field(default=None, description="Dated in this period. Leave out for any date.")
    limit: int = Field(default=20, ge=1, description=_LIMIT)
    offset: int = Field(default=0, ge=0, description=_OFFSET)
