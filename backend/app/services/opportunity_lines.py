"""Opportunity line items (decision 2026-11-27, docs/REQUIREMENTS.md, Opportunities). Revenue and sale items: see
services/opportunity_delivery.py.

Each line says what is sold: its SBU, Product or Services, and the Product / Service Offering value (values of the
line-level classifications: SBU, Offering and Product have their own columns; any other classification set to
"Opportunity Line Item" keeps its value in opportunity_line_classification_values). The opportunity value is the
sum of its lines.
Line-level classification filters and reports split an opportunity's value by its lines' shares (`line_shares`)."""

from collections import defaultdict
from datetime import UTC, datetime
from typing import NamedTuple
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.opportunity import (
    Opportunity,
    OpportunityLineClassificationValue,
    OpportunityLineItem,
    OpportunityRevenueTerm,
)
from app.schemas.enums import LineItemType, LineStatus, LookupCategory
from app.schemas.sales import LineItemIn, LineItemRead
from app.services import usd
from app.services.reference import ConfigSnapshot, check_classifications, require_lookup, unprocessable

# Dropped lines (decision 2026-12-02) are kept for history but never count: value, roll-ups, filters, reports.
ACTIVE = OpportunityLineItem.status == LineStatus.ACTIVE.value

# The column of a line that holds each line-level classification's value.
LINE_COLUMN = {"SBU": "sbu_value_id", "OFFERING": "offering_value_id", "PRODUCT": "product_value_id"}

# REVENUE_STREAM value reserved for the one system revenue row (decision 2026-12-03, services/opportunity_delivery).
SYSTEM_REVENUE_TYPE = "System Generated"


def _check_value(cfg: ConfigSnapshot, value_id: UUID | None, code: str, what: str, existing: UUID | None) -> None:
    cls = cfg.classification_by_code(code)
    value = cfg.values.get(value_id) if value_id else None
    if cls is None or value is None or value.classification_id != cls.id:
        raise unprocessable(f"Select the {what}.")
    if not value.is_active and value_id != existing:
        raise unprocessable(f"'{value.name}' is no longer an active {what}.")


def _check_extra(cfg: ConfigSnapshot, item: LineItemIn, existing: dict[UUID, UUID]) -> dict[UUID, UUID]:
    """The line's values for the other line-level classifications: only those classifications are accepted, each
    value must belong to its classification, and a mandatory one is required on every line."""
    extra = {c.id for c in cfg.extra_line_classifications(active_only=False)}
    unknown = [c for c, v in item.classifications.items() if v is not None and c not in extra]
    if unknown:
        raise unprocessable("A classification in the request is not captured on opportunity lines.")
    skip = tuple(c.code for c in cfg.classifications if c.id not in extra)  # everything else is not a line matter
    return check_classifications(cfg, item.classifications, existing, skip_codes=skip)


def line_value_of(item: LineItemIn) -> float:
    """Quantity x unit price when both are given, else the line value entered."""
    if item.quantity is not None and item.unit_price is not None:
        return round(item.quantity * item.unit_price, 2)
    return float(item.line_value or 0)


def build_line_item(cfg: ConfigSnapshot, opp_id: UUID, number: int, item: LineItemIn, existing: OpportunityLineItem | None = None,
                    existing_extra: dict[UUID, UUID] | None = None, *, currency: str, rate: float) -> OpportunityLineItem:
    """Validates one line (SBU; Services -> Service Offering, Product -> Product; lookups) and builds the row. An
    inactive value or lookup is accepted only when the line already had it. The values of other line-level
    classifications are kept on the row as `extra_classes` for `store_extra`."""
    _check_value(cfg, item.sbu_value_id, "SBU", "SBU", existing.sbu_value_id if existing else None)
    services = item.item_type == LineItemType.SERVICES
    if services:
        _check_value(cfg, item.offering_value_id, "OFFERING", "Service Offering", existing.offering_value_id if existing else None)
    else:
        _check_value(cfg, item.product_value_id, "PRODUCT", "Product", existing.product_value_id if existing else None)
    require_lookup(cfg, item.revenue_stream_id, LookupCategory.REVENUE_STREAM, "revenue stream",
                   allow=existing.revenue_stream_id if existing else None)
    if item.revenue_stream_id is not None and cfg.lookup_label(item.revenue_stream_id).lower() == SYSTEM_REVENUE_TYPE.lower():
        raise unprocessable(f"{SYSTEM_REVENUE_TYPE} is used only by the system revenue row. Choose another revenue stream.",
                            "REVENUE_TYPE_RESERVED")
    value = line_value_of(item)
    extra = _check_extra(cfg, item, existing_extra or {})
    row = OpportunityLineItem(
        id=existing.id if existing else uuid4(), opportunity_id=opp_id, line_number=number,
        sbu_value_id=item.sbu_value_id, item_type=item.item_type.value,
        offering_value_id=item.offering_value_id if services else None,
        product_value_id=None if services else item.product_value_id,
        description=item.description.strip(), quantity=item.quantity, unit_price=item.unit_price, line_value=value or 0,
        line_value_usd=usd.entered(currency, value, rate, item.line_value_usd,
                                   existing.line_value if existing else None, existing.line_value_usd if existing else None),
        revenue_stream_id=item.revenue_stream_id, arr=item.arr, remarks=item.remarks,
    )
    row.extra_classes = extra  # plain attribute, not a column
    return row


async def extra_values(db: AsyncSession, line_ids: list[UUID]) -> dict[UUID, dict[UUID, UUID]]:
    """{line: {classification: value}} for the other line-level classifications."""
    out: dict[UUID, dict[UUID, UUID]] = defaultdict(dict)
    for start in range(0, len(line_ids), 500):
        for line_id, cls_id, value_id in (await db.execute(
            select(OpportunityLineClassificationValue.line_item_id, OpportunityLineClassificationValue.classification_id,
                   OpportunityLineClassificationValue.value_id)
            .where(OpportunityLineClassificationValue.line_item_id.in_(line_ids[start:start + 500]))
        )).tuples():
            out[line_id][cls_id] = value_id
    return out


async def store_extra(db: AsyncSession, rows: list[OpportunityLineItem]) -> None:
    """Writes the values built by `build_line_item` (rows must already be flushed). Replaces what the lines had."""
    if not rows:
        return
    await db.execute(delete(OpportunityLineClassificationValue).where(OpportunityLineClassificationValue.line_item_id.in_([r.id for r in rows])))
    for row in rows:
        for cls_id, value_id in getattr(row, "extra_classes", {}).items():
            db.add(OpportunityLineClassificationValue(id=uuid4(), line_item_id=row.id, classification_id=cls_id, value_id=value_id))
    await db.flush()


async def line_items(db: AsyncSession, opp_id: UUID) -> list[OpportunityLineItem]:
    return list((await db.execute(
        select(OpportunityLineItem).where(OpportunityLineItem.opportunity_id == opp_id).order_by(OpportunityLineItem.line_number)
    )).scalars())


async def line_item_count(db: AsyncSession, opp_id: UUID) -> int:
    return await db.scalar(select(func.count()).select_from(OpportunityLineItem).where(OpportunityLineItem.opportunity_id == opp_id, ACTIVE)) or 0


async def line_item_counts(db: AsyncSession, ids: list[UUID]) -> dict[UUID, int]:
    if not ids:
        return {}
    fk = OpportunityLineItem.opportunity_id
    return dict((await db.execute(select(fk, func.count()).where(fk.in_(ids), ACTIVE).group_by(fk))).tuples().all())


async def lines_totals(db: AsyncSession, opp_id: UUID) -> tuple[float, float]:
    """(value, USD) of the active lines."""
    row = (await db.execute(
        select(func.sum(OpportunityLineItem.line_value), func.sum(OpportunityLineItem.line_value_usd))
        .where(OpportunityLineItem.opportunity_id == opp_id, ACTIVE))).one()
    return float(row[0] or 0), float(row[1] or 0)


async def restate_usd(db: AsyncSession, opp: Opportunity) -> None:
    """Every line at the opportunity's rate: only after its currency changed."""
    for line in await line_items(db, opp.id):
        line.line_value_usd = usd.entered(opp.currency, line.line_value, opp.exchange_rate, None)
    await db.flush()


class Replaced(NamedTuple):
    before: list  # [[description, value]] of the active lines before, for the audit
    after: list
    usd_before: list  # [[description, USD]]
    usd_after: list
    values_changed: bool  # a line was added or removed, or a value or USD value changed
    value_changes: tuple = ()  # (line number, old value, new value) of each kept line whose value changed


async def replace_lines(db: AsyncSession, cfg: ConfigSnapshot, opp: Opportunity, items: list[LineItemIn]) -> Replaced:
    """Replaces the opportunity's active lines (numbered 1..n, dropped lines after them). A line sent with its `id` is
    updated in place and keeps its revenue rows and sale items. A line left out is deleted with its own revenue rows
    (decision 2026-12-03: revenue always equals the value); its sale items become "All". Dropped lines are never
    edited or deleted here: they are history. The caller re-values the opportunity and reconciles its revenue
    (services/opportunity_delivery.reconcile_revenue)."""
    if not items:
        raise unprocessable("An opportunity needs at least one line: what is being sold.", "QUALIFICATION_REQUIRED", missing=["line_items"])
    all_lines = {line.id: line for line in await line_items(db, opp.id)}
    dropped = {i: line for i, line in all_lines.items() if line.status == LineStatus.DROPPED.value}
    existing = {i: line for i, line in all_lines.items() if i not in dropped}
    before = [[line.description, line.line_value] for line in existing.values()]
    usd_before = [[line.description, line.line_value_usd] for line in existing.values()]
    money_before = {i: (float(line.line_value), float(line.line_value_usd)) for i, line in existing.items()}
    sent = [i for i in items if i.id not in dropped]  # a dropped line sent back by a stale form stays as it is
    unknown = [i.id for i in sent if i.id and i.id not in existing]
    if unknown:
        raise unprocessable("A line in the request does not belong to this opportunity.")
    if not sent:
        raise unprocessable("An opportunity needs at least one active line: restore a dropped line or add one.",
                            "QUALIFICATION_REQUIRED", missing=["line_items"])
    current_extra = await extra_values(db, list(existing))
    built = [build_line_item(cfg, opp.id, n, item, existing.get(item.id) if item.id else None, current_extra.get(item.id) if item.id else None,
                             currency=opp.currency, rate=opp.exchange_rate)
             for n, item in enumerate(sent, start=1)]
    keep = {line.id for line in built}
    removed = [line_id for line_id in existing if line_id not in keep]
    if removed:
        await db.execute(delete(OpportunityRevenueTerm).where(OpportunityRevenueTerm.line_item_id.in_(removed)))
    for line_id in removed:
        await db.delete(existing[line_id])
    # Two passes keep (opportunity_id, line_number) unique while kept lines are renumbered.
    for line in [*existing.values(), *dropped.values()]:
        if line.id in keep or line.id in dropped:
            line.line_number = -line.line_number - 1000
    await db.flush()
    for row in built:
        current = existing.get(row.id)
        if current is None:
            db.add(row)
            continue
        for col in ("line_number", "sbu_value_id", "item_type", "offering_value_id", "product_value_id", "description",
                    "quantity", "unit_price", "line_value", "line_value_usd", "revenue_stream_id", "arr", "remarks"):
            setattr(current, col, getattr(row, col))
    for n, line in enumerate(sorted(dropped.values(), key=lambda x: -x.line_number), start=len(built) + 1):
        line.line_number = n
    await db.flush()
    await store_extra(db, built)
    return Replaced(
        before, [[line.description, line.line_value] for line in built],
        usd_before, [[line.description, line.line_value_usd] for line in built],
        money_before != {line.id: (float(line.line_value), float(line.line_value_usd)) for line in built},
        tuple((line.line_number, money_before[line.id][0], float(line.line_value)) for line in built
              if line.id in money_before and money_before[line.id][0] != float(line.line_value)),
    )


async def set_line_status(
    db: AsyncSession, line: OpportunityLineItem, status: LineStatus, *, reason_id: UUID | None = None, remarks: str | None = None
) -> None:
    """Drops or restores one line. The caller recomputes the opportunity's value."""
    line.status = status.value
    line.status_changed_at = datetime.now(UTC)
    line.drop_reason_id = reason_id if status == LineStatus.DROPPED else None
    line.drop_remarks = (remarks or "").strip() or None if status == LineStatus.DROPPED else None
    await db.flush()


async def dropped_line_ids(db: AsyncSession, opp_id: UUID) -> set[UUID]:
    return set((await db.execute(select(OpportunityLineItem.id).where(
        OpportunityLineItem.opportunity_id == opp_id, OpportunityLineItem.status == LineStatus.DROPPED.value))).scalars())


async def renumber(db: AsyncSession, opp_id: UUID) -> None:
    """Line numbers stay sequential (1..n). Two passes avoid the unique constraint."""
    items = await line_items(db, opp_id)
    for i, item in enumerate(items, start=1):
        item.line_number = -i
    await db.flush()
    for item in items:
        item.line_number = -item.line_number
    await db.flush()


async def line_item_reads(db: AsyncSession, cfg: ConfigSnapshot, items: list[OpportunityLineItem]) -> list[LineItemRead]:
    ids = [i.id for i in items]
    totals: dict[UUID, tuple[float, int]] = {}
    system: dict[UUID, float] = {}  # what the hidden system rows hold: 0 = people scheduled the whole line
    if ids:
        rows = await db.execute(
            select(OpportunityRevenueTerm.line_item_id, OpportunityRevenueTerm.system_generated,
                   func.coalesce(func.sum(OpportunityRevenueTerm.amount), 0), func.count())
            .where(OpportunityRevenueTerm.line_item_id.in_(ids))
            .group_by(OpportunityRevenueTerm.line_item_id, OpportunityRevenueTerm.system_generated)
        )
        for line_id, generated, total, n in rows.tuples():
            if generated:
                system[line_id] = round(float(total), 2)
            else:
                totals[line_id] = (float(total), int(n))

    extra = await extra_values(db, ids)

    def name(value_id: UUID | None) -> str:
        return cfg.values[value_id].name if value_id in cfg.values else ""

    return [
        LineItemRead.model_validate(i).model_copy(update={
            "sbu": name(i.sbu_value_id), "offering": name(i.offering_value_id), "product": name(i.product_value_id),
            "revenue_stream": cfg.lookup_label(i.revenue_stream_id), "drop_reason": cfg.lookup_label(i.drop_reason_id),
            "classifications": extra.get(i.id, {}),
            "scheduled_total": totals.get(i.id, (0.0, 0))[0], "revenue_term_count": totals.get(i.id, (0.0, 0))[1],
            "system_total": system.get(i.id, 0.0),
        })
        for i in items
    ]


# --- Roll-ups and value shares -------------------------------------------------------------------------------------


async def rollups(db: AsyncSession, cfg: ConfigSnapshot, ids: list[UUID]) -> dict[UUID, dict[str, list[str]]]:
    """Per opportunity: its SBUs and what it sells (offerings and products), largest line first, without repeats."""
    out: dict[UUID, dict[str, list[str]]] = {i: {"sbus": [], "sells": []} for i in ids}
    if not ids:
        return out
    rows = (await db.execute(
        select(OpportunityLineItem).where(OpportunityLineItem.opportunity_id.in_(ids), ACTIVE)
        .order_by(OpportunityLineItem.opportunity_id, OpportunityLineItem.line_value.desc())
    )).scalars()
    for line in rows:
        target = out[line.opportunity_id]
        for key, value_id in (("sbus", line.sbu_value_id), ("sells", line.offering_value_id or line.product_value_id)):
            value = cfg.values.get(value_id) if value_id else None
            if value and value.name not in target[key]:
                target[key].append(value.name)
    return out


def line_filter_condition(cls, value_id: UUID) -> ColumnElement:
    """Opportunities with at least one active line carrying this line-level classification value."""
    if cls.code in LINE_COLUMN:
        column = getattr(OpportunityLineItem, LINE_COLUMN[cls.code])
        return Opportunity.id.in_(select(OpportunityLineItem.opportunity_id).where(column == value_id, ACTIVE))
    link = OpportunityLineClassificationValue
    return Opportunity.id.in_(
        select(OpportunityLineItem.opportunity_id).join(link, link.line_item_id == OpportunityLineItem.id)
        .where(link.classification_id == cls.id, link.value_id == value_id, ACTIVE)
    )


def _line_value_select(ids: list[UUID], cls):
    """(opportunity, value of `cls` on the line, line value) of the active lines carrying a value."""
    if cls.code in LINE_COLUMN:
        column = getattr(OpportunityLineItem, LINE_COLUMN[cls.code])
        return (select(OpportunityLineItem.opportunity_id, column, OpportunityLineItem.line_value_usd)
                .where(OpportunityLineItem.opportunity_id.in_(ids), column.is_not(None), ACTIVE))
    link = OpportunityLineClassificationValue
    return (select(OpportunityLineItem.opportunity_id, link.value_id, OpportunityLineItem.line_value_usd)
            .join(link, link.line_item_id == OpportunityLineItem.id)
            .where(OpportunityLineItem.opportunity_id.in_(ids), link.classification_id == cls.id, ACTIVE))


async def line_shares(db: AsyncSession, ids: list[UUID], cls) -> dict[UUID, dict[UUID, float]]:
    """Per opportunity: {value of the line-level classification `cls`: share of the opportunity's line value}.
    Shares add up to 1, so a closed opportunity whose booked value differs from its lines' total is still split in
    full (pro rata). Lines worth 0 split evenly."""
    sums: dict[UUID, dict[UUID, float]] = defaultdict(lambda: defaultdict(float))
    counts: dict[UUID, dict[UUID, int]] = defaultdict(lambda: defaultdict(int))
    for start in range(0, len(ids), 500):
        for opp_id, value_id, amount in (await db.execute(_line_value_select(ids[start:start + 500], cls))).tuples():
            sums[opp_id][value_id] += float(amount or 0)
            counts[opp_id][value_id] += 1
    out: dict[UUID, dict[UUID, float]] = {}
    for opp_id, by_value in sums.items():
        total = sum(by_value.values())
        if total > 0:
            out[opp_id] = {v: amount / total for v, amount in by_value.items()}
        else:
            n = sum(counts[opp_id].values())
            out[opp_id] = {v: c / n for v, c in counts[opp_id].items()}
    return out


async def matching_fractions(db: AsyncSession, cfg: ConfigSnapshot, ids: list[UUID], chosen: dict[UUID, UUID]) -> dict[UUID, float] | None:
    """For a filter on line-level classifications ({classification: value}): per opportunity, the share of its line
    value on lines matching every chosen line-level value. Dashboards count only that share (an opportunity selling
    SBU A and SBU B adds only its SBU A lines to an SBU A view). None when no line-level classification is chosen."""
    matched = await matching_lines(db, cfg, ids, chosen)
    return matched[0] if matched else None


async def matching_lines(
    db: AsyncSession, cfg: ConfigSnapshot, ids: list[UUID], chosen: dict[UUID, UUID]
) -> tuple[dict[UUID, float], set[UUID]] | None:
    """matching_fractions plus the ids of the matching active lines (a revenue row on one line counts only when that
    line matches; an All row takes the opportunity's share). None when no line-level classification is chosen."""
    wanted = [(c, chosen[c.id]) for c in cfg.classifications if c.id in chosen and cfg.is_line_level(c)]
    if not wanted:
        return None
    builtin = {LINE_COLUMN[c.code]: v for c, v in wanted if c.code in LINE_COLUMN}
    extra = {c.id: v for c, v in wanted if c.code not in LINE_COLUMN}
    total: dict[UUID, float] = defaultdict(float)
    hit: dict[UUID, float] = defaultdict(float)
    n_all: dict[UUID, int] = defaultdict(int)
    n_hit: dict[UUID, int] = defaultdict(int)
    hit_lines: set[UUID] = set()
    columns = [getattr(OpportunityLineItem, col) for col in builtin]
    for start in range(0, len(ids), 500):
        batch = ids[start:start + 500]
        rows = await db.execute(
            select(OpportunityLineItem.id, OpportunityLineItem.opportunity_id, OpportunityLineItem.line_value_usd, *columns)
            .where(OpportunityLineItem.opportunity_id.in_(batch), ACTIVE)
        )
        found = rows.tuples().all()
        carried = await extra_values(db, [r[0] for r in found]) if extra else {}
        for line_id, opp_id, amount, *values in found:
            total[opp_id] += float(amount or 0)
            n_all[opp_id] += 1
            matches = all(v == want for v, want in zip(values, builtin.values(), strict=True)) and all(
                carried.get(line_id, {}).get(cid) == want for cid, want in extra.items())
            if matches:
                hit[opp_id] += float(amount or 0)
                n_hit[opp_id] += 1
                hit_lines.add(line_id)
    fractions = {i: (hit[i] / total[i]) if total[i] > 0 else (n_hit[i] / n_all[i] if n_all[i] else 0.0) for i in ids}
    return fractions, hit_lines
