"""Read-side helpers shared by the CRM services: a snapshot of the configuration
(sub-stages, currencies, financial years, classifications, lookups, geographies,
regions), fiscal-period arithmetic, USD conversion and id -> name lookups."""

import calendar
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.config import AppSettings, Currency, FinancialYear, LookupValue, StageFlow, SubStage
from app.models.sales_structure import (
    Classification,
    ClassificationValue,
    ClassificationValueLink,
    Geography,
    Region,
)
from app.models.users import User
from app.schemas.enums import BUILT_IN_LINE_CLASSIFICATIONS, ClassificationLevel, LookupCategory, MainStatus, StageType

# Every monetary figure in dashboards, reports, targets and Customer Value is in USD
# (decision A1, docs/V1-GAP-ANALYSIS.md). Transactions keep their own currency.
REPORTING_CURRENCY = "USD"


def unprocessable(message: str, code: str | None = None, **extra) -> HTTPException:
    detail: str | dict = {"code": code, "message": message, **extra} if code else message
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail)


async def get_settings(db: AsyncSession) -> AppSettings:
    """The single settings row, created with safe defaults on first use."""
    row = (await db.execute(select(AppSettings).limit(1))).scalar_one_or_none()
    if row is None:
        row = AppSettings(
            id=uuid4(),
            company_name="My Company",
            current_fy_id=None,
            engagement_inactivity_months=6,
            account_stale_days=60,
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


def add_months(d: date, months: int) -> date:
    month_index = d.month - 1 + months
    year, month = d.year + month_index // 12, month_index % 12 + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def fy_quarters(fy: FinancialYear) -> list[Period]:
    """Four consecutive 3-month quarters from the FY start."""
    out = []
    for q in range(4):
        start = add_months(fy.start_date, 3 * q)
        end = add_months(fy.start_date, 3 * (q + 1)) - timedelta(days=1)
        out.append(Period(key=f"{fy.id}|Q{q + 1}", label=f"Q{q + 1} {fy.label}", start=start, end=end))
    return out


def fy_months(fy: FinancialYear) -> list[Period]:
    """Twelve consecutive months from the FY start; month 1 is the FY's first month (targets are monthly)."""
    out = []
    for m in range(12):
        start = add_months(fy.start_date, m)
        end = add_months(fy.start_date, m + 1) - timedelta(days=1)
        out.append(Period(key=f"{fy.id}|M{m + 1}", label=start.strftime("%b %Y"), start=start, end=end))
    return out


def quarter_of_month(month: int) -> int:
    """The FY quarter (1..4) holding FY month 1..12."""
    return (month - 1) // 3 + 1


@dataclass
class ConfigSnapshot:
    settings: AppSettings
    sub_stages: dict[UUID, SubStage]
    rates: dict[str, float]
    financial_years: list[FinancialYear]
    classifications: list[Classification]
    values: dict[UUID, ClassificationValue]
    value_links: dict[UUID, set[UUID]]  # value -> parent values it applies to
    lookups: dict[UUID, LookupValue] = field(default_factory=dict)
    geographies: dict[UUID, Geography] = field(default_factory=dict)
    regions: dict[UUID, Region] = field(default_factory=dict)
    flows: dict[UUID, StageFlow] = field(default_factory=dict)

    # --- stage flows (decision 2026-12-11) ---
    def default_flow_id(self, main_status: MainStatus | str) -> UUID | None:
        value = main_status.value if isinstance(main_status, MainStatus) else main_status
        return next((f.id for f in self.flows.values() if f.main_status == value and f.is_default), None)

    def flow_of(self, main_status: MainStatus | str, flow_id: UUID | None) -> UUID | None:
        """A record's effective flow: its own, else the default of its Main Status (None before flows exist)."""
        return flow_id or self.default_flow_id(main_status)

    def in_flow(self, stage: SubStage, flow_id: UUID | None) -> bool:
        """Whether a record on `flow_id` (effective) may be in `stage`. Closing stages are shared by every flow; an
        open stage without a flow (data from before flows) counts as the default flow's."""
        if stage.stage_type != StageType.OPEN.value:
            return True
        own = stage.flow_id or self.default_flow_id(stage.main_status)
        return own == flow_id

    def flow_stages(self, main_status: MainStatus, flow_id: UUID | None) -> list[SubStage]:
        """The stages a record on `flow_id` (effective) moves through, in order: its flow's open stages, then the
        shared closing ones."""
        return [s for s in self.stages_of(main_status) if self.in_flow(s, flow_id)]

    # --- stages ---
    def stage(self, stage_id: UUID) -> SubStage:
        return self.sub_stages[stage_id]

    def stages_of(self, main_status: MainStatus) -> list[SubStage]:
        return sorted(
            (s for s in self.sub_stages.values() if s.main_status == main_status.value), key=lambda s: s.sort_order
        )

    def stage_ids(self, stage_type: StageType) -> list[UUID]:
        return [s.id for s in self.sub_stages.values() if s.stage_type == stage_type.value]

    # --- periods ---
    def fy(self, fy_id: UUID | None) -> FinancialYear | None:
        return next((f for f in self.financial_years if f.id == fy_id), None)

    @property
    def current_fy(self) -> FinancialYear | None:
        today = date.today()
        by_date = next((f for f in self.financial_years if f.start_date <= today <= f.end_date), None)
        return self.fy(self.settings.current_fy_id) or by_date or (self.financial_years[-1] if self.financial_years else None)

    def quarter_period(self, fy_id: UUID, quarter: int) -> Period:
        fy = self.fy(fy_id)
        if fy is None or quarter not in (1, 2, 3, 4):
            raise unprocessable("Unknown financial year or quarter.")
        return fy_quarters(fy)[quarter - 1]

    def month_period(self, fy_id: UUID, month: int) -> Period:
        fy = self.fy(fy_id)
        if fy is None or not 1 <= month <= 12:
            raise unprocessable("Unknown financial year or month.")
        return fy_months(fy)[month - 1]

    def resolve_period(self, key: str | None) -> Period | None:
        """'all'/None -> None; '<fy id>' -> the year; '<fy id>|Q2' -> that quarter; '<fy id>|M5' -> that FY
        month (the Sales Targets drill-down from a monthly target)."""
        if not key or key == "all":
            return None
        fy_part, _, quarter = key.partition("|")
        try:
            fy = self.fy(UUID(fy_part))
        except ValueError:
            fy = None
        if fy is None:
            raise unprocessable(f"Unknown period '{key}'")
        if not quarter:
            return Period(key=key, label=fy.label, start=fy.start_date, end=fy.end_date)
        quarters = {p.key: p for p in [*fy_quarters(fy), *fy_months(fy)]}
        if key not in quarters:
            raise unprocessable(f"Unknown period '{key}'")
        return quarters[key]

    def quarter_of(self, d: date | None) -> Period | None:
        """The fiscal quarter containing d (calendar quarter when no FY covers it)."""
        if d is None:
            return None
        for fy in self.financial_years:
            if fy.start_date <= d <= fy.end_date:
                for p in fy_quarters(fy):
                    if p.start <= d <= p.end:
                        return p
        q = (d.month - 1) // 3 + 1
        start = date(d.year, (q - 1) * 3 + 1, 1)
        return Period(key=f"cal-{d.year}-Q{q}", label=f"CY{d.year} Q{q}", start=start, end=add_months(start, 3) - timedelta(days=1))

    # --- classifications ---
    def classification(self, cls_id: UUID) -> Classification | None:
        return next((c for c in self.classifications if c.id == cls_id), None)

    def classification_by_code(self, code: str) -> Classification | None:
        return next((c for c in self.classifications if c.code == code), None)

    def is_line_level(self, cls: Classification) -> bool:
        """Captured on each opportunity line (not on the header)."""
        return cls.code in BUILT_IN_LINE_CLASSIFICATIONS or cls.capture_level == ClassificationLevel.LINE_ITEM.value

    def line_codes(self) -> tuple[str, ...]:
        return tuple(c.code for c in self.classifications if self.is_line_level(c))

    def extra_line_classifications(self, *, active_only: bool = True) -> list[Classification]:
        """Line-level classifications other than SBU / Offering / Product: stored in opportunity_line_classification_values."""
        return [c for c in self.classifications
                if self.is_line_level(c) and c.code not in BUILT_IN_LINE_CLASSIFICATIONS and (c.is_active or not active_only)]

    def lookup_label(self, lookup_id: UUID | None) -> str:
        row = self.lookups.get(lookup_id) if lookup_id else None
        return row.label if row else ""

    def lookups_of(self, category: LookupCategory) -> list[LookupValue]:
        return sorted((lv for lv in self.lookups.values() if lv.category == category.value), key=lambda lv: lv.sort_order)


async def load_config(db: AsyncSession) -> ConfigSnapshot:
    settings = await get_settings(db)
    stages = {s.id: s for s in (await db.execute(select(SubStage).order_by(SubStage.sort_order))).scalars()}
    rates = {c.code: c.rate_to_usd for c in (await db.execute(select(Currency))).scalars()}
    rates.setdefault(REPORTING_CURRENCY, 1.0)
    fys = list((await db.execute(select(FinancialYear).order_by(FinancialYear.start_date))).scalars())
    classes = list((await db.execute(select(Classification).order_by(Classification.sort_order))).scalars())
    values = {v.id: v for v in (await db.execute(select(ClassificationValue))).scalars()}
    links: dict[UUID, set[UUID]] = {}
    for link in (await db.execute(select(ClassificationValueLink))).scalars():
        links.setdefault(link.value_id, set()).add(link.parent_value_id)
    return ConfigSnapshot(
        settings=settings, sub_stages=stages, rates=rates, financial_years=fys, classifications=classes,
        values=values, value_links=links,
        lookups={lv.id: lv for lv in (await db.execute(select(LookupValue))).scalars()},
        geographies={g.id: g for g in (await db.execute(select(Geography))).scalars()},
        flows={f.id: f for f in (await db.execute(select(StageFlow))).scalars()},
        regions={r.id: r for r in (await db.execute(select(Region))).scalars()},
    )


async def user_names(db: AsyncSession, ids) -> dict[UUID, str]:
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = await db.execute(select(User.id, User.full_name).where(User.id.in_(wanted)))
    return dict(rows.tuples().all())


async def require_active_user(db: AsyncSession, user_id: UUID, what: str = "Owner") -> User:
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise unprocessable(f"{what} must be an active user.")
    return user


def require_lookup(
    snapshot: ConfigSnapshot, lookup_id: UUID | None, category: LookupCategory, what: str, *, allow: UUID | None = None
) -> None:
    """Validates a lookup reference: right category and active (or the value the
    record already had, so deactivating a value never blocks unrelated edits)."""
    if lookup_id is None:
        return
    row = snapshot.lookups.get(lookup_id)
    if row is None or row.category != category.value or (not row.is_active and lookup_id != allow):
        raise unprocessable(f"Unknown or inactive {what}.")


def check_geo(cfg: ConfigSnapshot, geography_id: UUID | None, region_id: UUID | None, *, existing: tuple = (None, None)) -> None:
    """Geography / region must be active (unless already on the record) and the
    region must belong to the geography."""
    old_geo, old_region = existing
    if geography_id is not None:
        geo = cfg.geographies.get(geography_id)
        if geo is None or (not geo.is_active and geography_id != old_geo):
            raise unprocessable("Unknown or inactive geography.")
    if region_id is not None:
        region = cfg.regions.get(region_id)
        if region is None or (not region.is_active and region_id != old_region):
            raise unprocessable("Unknown or inactive region.")
        if geography_id is None or region.geography_id != geography_id:
            raise unprocessable("The region must belong to the selected geography.")


async def check_currency(db: AsyncSession, currency: str, *, existing: str | None = None) -> None:
    if currency == existing or currency == REPORTING_CURRENCY:
        return
    active = set((await db.execute(select(Currency.code).where(Currency.is_active.is_(True)))).scalars())
    if currency not in active:
        raise unprocessable(f"Unknown or inactive currency '{currency}'.")


# Classifications chosen per opportunity line, not on the opportunity header (decision 2026-11-27): what is sold.
# Leads keep SBU (and may keep an offering of interest) on their header.
# From 2026-12-02 the level is a setting on each classification (capture_level); SBU, Offering and Product stay
# line-level always (BUILT_IN_LINE_CLASSIFICATIONS).


def check_classifications(
    cfg: ConfigSnapshot,
    chosen: dict[UUID, UUID | None],
    existing: dict[UUID, UUID] | None = None,
    *,
    enforce_mandatory: bool = True,
    check_links: bool = True,
    skip_codes: tuple[str, ...] = (),
) -> dict[UUID, UUID]:
    """Validates {classification: value} choices and returns the cleaned map.
    An inactive value is allowed only if the record already had it; a dependent
    value must apply to the chosen parent value. Targets pass enforce_mandatory=False and
    check_links=False: any subset, and no validation of dimension combinations. Classifications whose code is in
    `skip_codes` (the line-level ones on an opportunity header) are neither accepted nor required."""
    existing = existing or {}
    skipped = {c.id for c in cfg.classifications if c.code in skip_codes}
    cleaned = {c: v for c, v in chosen.items() if v is not None and c not in skipped}
    classes = {c.id: c for c in cfg.classifications}
    for cls_id, value_id in cleaned.items():
        cls = classes.get(cls_id)
        value = cfg.values.get(value_id)
        if cls is None or value is None or value.classification_id != cls_id:
            raise unprocessable("Unknown classification or classification value.")
        if (not value.is_active or not cls.is_active) and existing.get(cls_id) != value_id:
            raise unprocessable(f"'{value.name}' is no longer an active {cls.name} value.")
        if check_links and cls.depends_on_id and cleaned.get(cls.depends_on_id) and existing.get(cls_id) != value_id:
            parents = cfg.value_links.get(value_id)
            if parents and cleaned[cls.depends_on_id] not in parents:
                parent_cls = classes.get(cls.depends_on_id)
                raise unprocessable(
                    f"'{value.name}' does not apply to the selected {parent_cls.name if parent_cls else 'value'}."
                )
    if enforce_mandatory:
        for cls in cfg.classifications:
            if cls.is_active and cls.is_mandatory and cls.id not in cleaned and cls.id not in skipped:
                raise unprocessable(f"{cls.name} is required.")
    return cleaned
