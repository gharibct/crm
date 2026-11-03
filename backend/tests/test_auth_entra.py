import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.auth import resolve_entra_user
from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.models.users import User

TENANT = "11111111-1111-1111-1111-111111111111"


@pytest.fixture(autouse=True)
def _tenant(monkeypatch):
    monkeypatch.setattr(settings, "entra_tenant_id", TENANT)


def _claims(**overrides):
    return {"tid": TENANT, "oid": "OID-ADMIN", "email": "admin@example.com", **overrides}


async def test_first_sign_in_binds_oid_by_email():
    async with AsyncSessionLocal() as db:
        user = await resolve_entra_user(db, _claims())
        assert user.entra_oid == "oid-admin" and user.last_login_at is not None


async def test_known_oid_wins_over_email():
    async with AsyncSessionLocal() as db:
        await resolve_entra_user(db, _claims())
        again = await resolve_entra_user(db, _claims(email="changed@example.com"))
        assert again.email == "admin@example.com"


async def test_wrong_tenant_rejected():
    async with AsyncSessionLocal() as db:
        with pytest.raises(HTTPException) as exc:
            await resolve_entra_user(db, _claims(tid="other"))
        assert exc.value.status_code == 403


async def test_unknown_user_not_provisioned():
    async with AsyncSessionLocal() as db:
        with pytest.raises(HTTPException) as exc:
            await resolve_entra_user(db, _claims(email="stranger@example.com"))
        assert exc.value.status_code == 403
        assert (await db.execute(select(User).where(User.email == "stranger@example.com"))).first() is None


async def test_user_bound_to_other_oid_cannot_be_taken_over():
    async with AsyncSessionLocal() as db:
        await resolve_entra_user(db, _claims())
        with pytest.raises(HTTPException) as exc:
            await resolve_entra_user(db, _claims(oid="attacker-oid"))
        assert exc.value.status_code == 403


async def test_inactive_user_rejected(admin):
    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.ldap_username == "admin"))).scalar_one()
        user.is_active = False
        await db.commit()
    async with AsyncSessionLocal() as db:
        with pytest.raises(HTTPException) as exc:
            await resolve_entra_user(db, _claims())
        assert exc.value.status_code == 403
