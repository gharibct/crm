"""Read-side helpers shared by the CRM services: a snapshot of the configuration
(stages, currencies, financial years, dimensions), fiscal-period arithmetic and
id -> display-name lookups for list responses."""

import calendar
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.config import AppSettings, Currency, Dimension, DimensionValue, FinancialYear, LookupValue, Stage
from app.models.customers import Account
from app.models.org import OrgUnit
from app.models.users import User
from app.schemas.enums import RoleCode, StageType


async def get_settings(db: AsyncSession) -> AppSettings:
    """The single settings row, created with safe defaults on first use."""
    row = (await db.execute(select(AppSettings).limit(1))).scalar_one_or_none()
    if row is None:
        row = AppSettings(
            id=uuid4(),
            company_name="My Company",
            base_currency="INR",
            probability_override_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER],
            planning_roles=[RoleCode.ADMIN, RoleCode.SALES_HEAD, RoleCode.SALES_MANAGER],
            org_level_names=[],
            updated_at=datetime.now(UTC),
        )
        db.add(row)
        await db.flush()
    return row


@dataclass(frozen=True)
class Period:
    key: str
    label: str
    start: date
    end: date


def _add_months(d: date, months: int) -> date:
    month_index = d.month - 1 + months
    year, month = d.year + month_index // 12, month_index % 12 + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def fy_quarters(fy: FinancialYear) -> list[Period]:
    """Four consecutive 3-month quarters from the FY start."""
    out = []
    for q in range(4):
        start = _add_months(fy.start_date, 3 * q)
        end = _add_months(fy.start_date, 3 * (q + 1)) - timedelta(days=1)
        out.append(Period(key=f"{fy.id}|Q{q + 1}", label=f"Q{q + 1} {fy.label}", start=start, end=end))
    return out


@dataclass
class ConfigSnapshot:
    settings: AppSettings
    stages: dict[UUID, Stage]
    rates: dict[str, float]
    financial_years: list[FinancialYear]
    dimensions: list[Dimension]
    values: dict[UUID, DimensionValue]
    lookups: dict[UUID, LookupValue] = field(default_factory=dict)

    def stage(self, stage_id: UUID) -> Stage:
        return self.stages[stage_id]

    def stage_ids(self, stage_type: StageType) -> list[UUID]:
        return [s.id for s in self.stages.values() if s.stage_type == stage_type.value]

    def to_base(self, value: float, currency: str) -> float:
        return float(value) * self.rates.get(currency, 1.0)

    def fy(self, fy_id: UUID | None) -> FinancialYear | None:
        return next((f for f in self.financial_years if f.id == fy_id), None)

    @property
    def current_fy(self) -> FinancialYear | None:
        return self.fy(self.settings.current_fy_id) or (self.financial_years[0] if self.financial_years else None)

    def resolve_period(self, key: str | None) -> Period | None:
        """'all'/None -> None; '<fy id>' -> the year; '<fy id>|Q2' -> that quarter."""
        if not key or key == "all":
            return None
        fy_part, _, quarter = key.partition("|")
        try:
            fy = self.fy(UUID(fy_part))
        except ValueError:
            fy = None
        if fy is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown period '{key}'")
        if not quarter:
            return Period(key=key, label=fy.label, start=fy.start_date, end=fy.end_date)
        quarters = {p.key: p for p in fy_quarters(fy)}
        if key not in quarters:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown period '{key}'")
        return quarters[key]

    def quarter_of(self, d: date | None) -> tuple[str, str, str]:
        """(key, label, sort) of the fiscal quarter containing d; calendar quarter
        when no financial year covers it; ('none', ...) when there is no date."""
        if d is None:
            return "none", "No close date", "9999"
        for fy in self.financial_years:
            if fy.start_date <= d <= fy.end_date:
                for p in fy_quarters(fy):
                    if p.start <= d <= p.end:
                        return p.key, p.label, p.start.isoformat()
        q = (d.month - 1) // 3 + 1
        return f"cal-{d.year}-Q{q}", f"CY{d.year} Q{q}", f"{d.year}-{(q - 1) * 3 + 1:02d}"

    def resolve_quarter(self, key: str) -> tuple[date, date] | None:
        """Date range of a quarter_of() key; None for 'none'."""
        if key == "none":
            return None
        if key.startswith("cal-"):
            try:
                _, year, q = key.split("-")
                start = date(int(year), (int(q[1]) - 1) * 3 + 1, 1)
            except (ValueError, IndexError) as exc:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown quarter '{key}'") from exc
            return start, _add_months(start, 3) - timedelta(days=1)
        period = self.resolve_period(key)
        assert period is not None
        return period.start, period.end


async def load_config(db: AsyncSession) -> ConfigSnapshot:
    settings = await get_settings(db)
    stages = {s.id: s for s in (await db.execute(select(Stage).order_by(Stage.sort_order))).scalars()}
    rates = {c.code: c.rate_to_base for c in (await db.execute(select(Currency))).scalars()}
    rates.setdefault(settings.base_currency, 1.0)
    fys = list((await db.execute(select(FinancialYear).order_by(FinancialYear.start_date))).scalars())
    dims = list((await db.execute(select(Dimension).order_by(Dimension.sort_order))).scalars())
    values = {v.id: v for v in (await db.execute(select(DimensionValue))).scalars()}
    lookups = {lv.id: lv for lv in (await db.execute(select(LookupValue))).scalars()}
    return ConfigSnapshot(
        settings=settings, stages=stages, rates=rates, financial_years=fys, dimensions=dims, values=values,
        lookups=lookups,
    )


async def user_names(db: AsyncSession, ids) -> dict[UUID, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = await db.execute(select(User.id, User.full_name).where(User.id.in_(wanted)))
    return dict(rows.tuples().all())


async def account_names(db: AsyncSession, ids) -> dict[UUID, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = await db.execute(select(Account.id, Account.name).where(Account.id.in_(wanted)))
    return dict(rows.tuples().all())


async def all_units(db: AsyncSession) -> list[OrgUnit]:
    return list((await db.execute(select(OrgUnit))).scalars())


async def require_active_user(db: AsyncSession, user_id: UUID, what: str = "Owner") -> User:
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{what} must be an active user.")
    return user


def require_lookup(snapshot: ConfigSnapshot, lookup_id: UUID | None, category, what: str, *, allow: UUID | None = None):
    """Validates a lookup reference: right category and active (or the value the
    record already had, so deactivating a value never blocks unrelated edits)."""
    if lookup_id is None:
        return
    row = snapshot.lookups.get(lookup_id)
    if row is None or row.category != category.value or (not row.is_active and lookup_id != allow):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown or inactive {what}.")
