"""User Access History (Administration): who has used the application, when they last did, and the sign-in log.

Reads users.last_login_at / last_seen_at and the auth.* / work_as.* rows of user_activity_log (endpoints/auth.py).
Same permission as User Management: it is a view over the user directory, not sales data, so no row scope."""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, pagination_params, require_permission
from app.core.db import get_db
from app.models.audit import UserActivityLog
from app.models.users import Role, User
from app.schemas.access_history import AccessActivity, AccessEvent, AccessEventRead, AccessSummary, UserAccessRead
from app.schemas.common import Page
from app.services.reference import user_names

router = APIRouter(
    prefix="/access-history", tags=["User Access History"], dependencies=[Depends(require_permission("admin.users"))]
)

_ACTIONS: dict[AccessEvent, str] = {
    AccessEvent.SIGN_IN: "auth.login",
    AccessEvent.SIGN_OUT: "auth.logout",
    AccessEvent.WORK_AS_START: "work_as.start",
    AccessEvent.WORK_AS_STOP: "work_as.stop",
}
_EVENTS = {v: k for k, v in _ACTIONS.items()}

# Last time active: the last request in a session, else the last sign-in (sessions from before last_seen_at existed).
_LAST_ACTIVE = func.coalesce(User.last_seen_at, User.last_login_at)


def _since(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


def _activity_condition(activity: AccessActivity) -> ColumnElement[bool]:
    match activity:
        case AccessActivity.DAY:
            return _LAST_ACTIVE >= _since(1)
        case AccessActivity.WEEK:
            return _LAST_ACTIVE >= _since(7)
        case AccessActivity.MONTH:
            return _LAST_ACTIVE >= _since(30)
        case AccessActivity.IDLE_MONTH:
            return _LAST_ACTIVE < _since(30)
        case AccessActivity.NEVER:
            return _LAST_ACTIVE.is_(None)


@router.get("/summary", response_model=AccessSummary)
async def access_summary(db: AsyncSession = Depends(get_db)):
    def count_if(cond: ColumnElement[bool]):
        return func.sum(case((cond, 1), else_=0))

    row = (
        await db.execute(
            select(
                func.count(User.id),
                count_if(_LAST_ACTIVE >= _since(1)),
                count_if(_LAST_ACTIVE >= _since(7)),
                count_if(_LAST_ACTIVE >= _since(30)),
                count_if(_LAST_ACTIVE.is_(None)),
            ).where(User.is_active.is_(True))
        )
    ).one()
    total, day, week, month, never = (int(v or 0) for v in row)
    return AccessSummary(active_users=total, active_day=day, active_week=week, active_month=month, never_signed_in=never)


@router.get("/users", response_model=Page[UserAccessRead])
async def list_user_access(
    search: str | None = Query(default=None, description="Name, username or email."),
    role_code: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    activity: AccessActivity | None = Query(default=None),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
):
    """Most recently active first; never signed in last."""
    conditions: list[ColumnElement[bool]] = []
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        conditions.append(or_(User.full_name.ilike(pattern), User.email.ilike(pattern), User.ldap_username.ilike(pattern)))
    if role_code:
        conditions.append(Role.code == role_code)
    if is_active is not None:
        conditions.append(User.is_active.is_(is_active))
    if activity is not None:
        conditions.append(_activity_condition(activity))

    base = select(User, Role.name).join(Role, Role.id == User.role_id).where(and_(*conditions))
    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar_one()
    rows = (
        await db.execute(
            base.order_by(case((_LAST_ACTIVE.is_(None), 1), else_=0), _LAST_ACTIVE.desc(), func.lower(User.full_name))
            .offset(pagination.skip)
            .limit(pagination.limit)
        )
    ).all()

    ids = [u.id for u, _ in rows]
    counts: dict[UUID, int] = {}
    if ids:
        counted = await db.execute(
            select(UserActivityLog.user_id, func.count())
            .where(
                UserActivityLog.action == "auth.login",
                UserActivityLog.user_id.in_(ids),
                UserActivityLog.created_at >= _since(30),
            )
            .group_by(UserActivityLog.user_id)
        )
        counts = dict(counted.tuples().all())

    items = [
        UserAccessRead(
            id=u.id,
            full_name=u.full_name,
            email=u.email,
            ldap_username=u.ldap_username,
            role_name=role_name,
            is_active=u.is_active,
            last_login_at=u.last_login_at,
            last_seen_at=u.last_seen_at,
            sign_ins_30d=counts.get(u.id, 0),
        )
        for u, role_name in rows
    ]
    return Page(items=items, total=total, skip=pagination.skip, limit=pagination.limit)


@router.get("/events", response_model=Page[AccessEventRead])
async def list_access_events(
    user_id: UUID | None = Query(default=None),
    event: AccessEvent | None = Query(default=None),
    since: datetime | None = Query(default=None, description="From this moment (the client sends local midnight)."),
    until: datetime | None = Query(default=None, description="Before this moment."),
    pagination: PaginationParams = Depends(pagination_params),
    db: AsyncSession = Depends(get_db),
):
    """The sign-in log, newest first. Work as rows say who was at the keyboard and whom they worked as."""
    conditions: list[ColumnElement[bool]] = [
        UserActivityLog.action.in_([_ACTIONS[event]] if event else list(_ACTIONS.values()))
    ]
    if user_id is not None:
        conditions.append(UserActivityLog.user_id == user_id)
    if since is not None:
        conditions.append(UserActivityLog.created_at >= since)
    if until is not None:
        conditions.append(UserActivityLog.created_at < until)

    where = and_(*conditions)
    total = (await db.execute(select(func.count(UserActivityLog.id)).where(where))).scalar_one()
    logs = (
        await db.execute(
            select(UserActivityLog)
            .where(where)
            .order_by(UserActivityLog.created_at.desc(), UserActivityLog.id)
            .offset(pagination.skip)
            .limit(pagination.limit)
        )
    ).scalars().all()

    names = await user_names(db, [log.user_id for log in logs] + [log.entity_id for log in logs])

    def detail(log: UserActivityLog) -> str | None:
        if log.action == "auth.login":
            return (log.details or {}).get("method")
        if log.action.startswith("work_as."):
            return names.get(log.entity_id) or (log.details or {}).get("user")
        return None

    items = [
        AccessEventRead(
            id=log.id,
            at=log.created_at,
            user_id=log.user_id,
            user_name=names.get(log.user_id, "Unknown user"),
            event=_EVENTS[log.action],
            detail=detail(log),
        )
        for log in logs
    ]
    return Page(items=items, total=total, skip=pagination.skip, limit=pagination.limit)
