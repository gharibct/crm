from uuid import UUID

from tests.helpers import create_si


def _file(name="notes.txt", content=b"hello"):
    return {"file": (name, content, "text/plain")}


def _url(opp_id, *rest):
    return "/".join(["/api/v1/attachments/initiative", opp_id, *rest])


async def test_upload_list_download_delete(seller, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    up = await seller.post(_url(opp_id), files=_file())
    assert up.status_code == 201, up.text
    att = up.json()
    assert att["file_name"] == "notes.txt" and att["file_size"] == 5
    assert att["uploaded_by_name"]  # shown in the file list beside size and date

    listed = (await seller.get(_url(opp_id))).json()
    assert [a["id"] for a in listed] == [att["id"]]
    assert listed[0]["uploaded_by_name"] == att["uploaded_by_name"]
    dl = await seller.get(_url(opp_id, att["id"]))
    assert dl.status_code == 200 and dl.content == b"hello"

    assert (await seller.delete(_url(opp_id, att["id"]))).status_code == 204
    assert (await seller.get(_url(opp_id))).json() == []


async def test_rejects_bad_extension_and_oversize(seller, seeded_db, monkeypatch):
    opp_id = (await create_si(seller, seeded_db))["id"]
    assert (await seller.post(_url(opp_id), files=_file("run.exe"))).status_code == 400
    assert (await seller.post(_url(opp_id), files=_file("noext"))).status_code == 400
    monkeypatch.setattr("app.services.attachments.settings.attachment_max_mb", 0)
    assert (await seller.post(_url(opp_id), files=_file("a.txt", b"x"))).status_code == 400


async def test_path_in_filename_cannot_escape_storage(seller, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    att = (await seller.post(_url(opp_id), files=_file("../../evil.txt"))).json()
    from app.core.db import AsyncSessionLocal
    from app.models.attachment import Attachment

    async with AsyncSessionLocal() as db:
        row = await db.get(Attachment, UUID(att["id"]))
    assert ".." not in row.file_path and row.file_path.startswith(f"initiative/{opp_id}/")


async def test_attachments_follow_initiative_scope(seller, seller2, head, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    att = (await seller.post(_url(opp_id), files=_file())).json()

    # seller2 cannot see the initiative, so cannot see, fetch, add or remove its files.
    assert (await seller2.get(_url(opp_id))).status_code == 404
    assert (await seller2.get(_url(opp_id, att["id"]))).status_code == 404
    assert (await seller2.post(_url(opp_id), files=_file())).status_code == 404
    assert (await seller2.delete(_url(opp_id, att["id"]))).status_code == 404

    assert len((await head.get(_url(opp_id))).json()) == 1


async def test_only_uploader_or_oversight_can_delete(seller, manager, head, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    mine = (await seller.post(_url(opp_id), files=_file("mine.txt", b"a"))).json()
    theirs = (await manager.post(_url(opp_id), files=_file("theirs.txt", b"b"))).json()

    assert (await seller.delete(_url(opp_id, theirs["id"]))).status_code == 403
    assert (await head.delete(_url(opp_id, mine["id"]))).status_code == 204
    assert (await manager.delete(_url(opp_id, theirs["id"]))).status_code == 204


async def test_unknown_entity_type_and_cross_entity_id(seller, seeded_db):
    first, second = (await create_si(seller, seeded_db))["id"], (await create_si(seller, seeded_db))["id"]
    att = (await seller.post(_url(first), files=_file())).json()
    assert (await seller.get(f"/api/v1/attachments/nope/{first}")).status_code == 404
    assert (await seller.get(_url(second, att["id"]))).status_code == 404


async def test_deleting_initiative_removes_its_files(seller, admin, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    await seller.post(_url(opp_id), files=_file())
    assert (await admin.delete(f"/api/v1/initiatives/{opp_id}")).status_code == 204
    from sqlalchemy import func, select

    from app.core.db import AsyncSessionLocal
    from app.models.attachment import Attachment

    async with AsyncSessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(Attachment))).scalar_one() == 0


async def test_account_files_are_shared(seller2, seeded_db):
    url = f"/api/v1/attachments/account/{seeded_db['account']}"
    assert (await seller2.post(url, files=_file())).status_code == 201


async def test_requires_login(client, seller, seeded_db):
    opp_id = (await create_si(seller, seeded_db))["id"]
    assert (await client.get(_url(opp_id))).status_code == 401
