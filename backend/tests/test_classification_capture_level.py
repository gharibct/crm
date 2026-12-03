"""Where a classification is captured (decision 2026-12-02): on the opportunity header or on each opportunity line.
SBU / Service Offering / Product are always line-level; any other classification can be moved to the lines, where
its value is kept per line (opportunity_line_classification_values) and drives filters."""

from tests.helpers import API, create_opportunity, line, opportunity_payload

CLS = f"{API}/sales-structure/classifications"
URL = f"{API}/opportunities"


async def _move_to_lines(admin, ids, code: str = "PRACTICE"):
    return await admin.patch(f"{CLS}/{ids[f'cls:{code}']}", json={"capture_level": "Opportunity Line Item"})


async def test_built_in_classifications_stay_on_the_lines(admin, seeded_db):
    ids = seeded_db
    read = (await admin.get(f"{API}/sales-structure")).json()
    levels = {c["code"]: c["capture_level"] for c in read["classifications"]}
    assert levels["SBU"] == levels["OFFERING"] == levels["PRODUCT"] == "Opportunity Line Item"
    assert levels["PRACTICE"] == levels["VERTICAL"] == "Header"
    resp = await admin.patch(f"{CLS}/{ids['cls:SBU']}", json={"capture_level": "Header"})
    assert resp.status_code == 422


async def test_only_admins_change_the_level(seller, seeded_db):
    assert (await _move_to_lines(seller, seeded_db)).status_code in (401, 403)


async def test_practice_on_the_line(admin, seller, seeded_db):
    ids = seeded_db
    assert (await _move_to_lines(admin, ids)).json()["capture_level"] == "Opportunity Line Item"
    practice = ids["cls:PRACTICE"]
    ai, cloud = str(ids["val:AI"]), str(ids["val:CLOUD"])
    opp = await create_opportunity(seller, ids, line_items=[
        line(ids, 60_000, classifications={str(practice): ai}),
        line(ids, 40_000, sbu="INFRA", product="MAXIMO", description="Licences", classifications={str(practice): cloud}),
    ])
    lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    assert [ln["classifications"] for ln in lines] == [{str(practice): ai}, {str(practice): cloud}]
    # Filter: the opportunity has a line carrying AI; none carries a value that no line has.
    hit = (await seller.get(URL, params={"cls": f"{practice}:{ai}"})).json()
    assert [r["id"] for r in hit["items"]] == [opp["id"]]
    # Editing the lines keeps / changes the values.
    body = [{**line(ids, 60_000, classifications={str(practice): cloud}), "id": lines[0]["id"]},
            {**line(ids, 40_000, sbu="INFRA", product="MAXIMO", description="Licences"), "id": lines[1]["id"]}]
    saved = (await seller.put(f"{URL}/{opp['id']}/line-items", json=body)).json()
    assert saved[0]["classifications"] == {str(practice): cloud} and saved[1]["classifications"] == {}


async def test_line_value_must_belong_to_its_classification(admin, seller, seeded_db):
    ids = seeded_db
    await _move_to_lines(admin, ids)
    resp = await seller.post(URL, json={**opportunity_payload(ids),
                                        "line_items": [line(ids, 1_000, classifications={str(ids["cls:PRACTICE"]): str(ids["val:DIGITAL"])})]})
    assert resp.status_code == 422


async def test_level_cannot_change_once_values_are_recorded(admin, seller, seeded_db):
    ids = seeded_db
    await _move_to_lines(admin, ids)
    await create_opportunity(seller, ids, line_items=[line(ids, 1_000, classifications={str(ids["cls:PRACTICE"]): str(ids["val:AI"])})])
    back = await admin.patch(f"{CLS}/{ids['cls:PRACTICE']}", json={"capture_level": "Header"})
    assert back.status_code == 409


async def test_system_classifications_cannot_be_deleted(admin, seeded_db):
    ids = seeded_db
    read = {c["code"]: c for c in (await admin.get(f"{API}/sales-structure")).json()["classifications"]}
    assert read["SBU"]["is_system"] and read["OFFERING"]["is_system"] and read["PRODUCT"]["is_system"]
    assert not read["PRACTICE"]["is_system"]
    assert (await admin.delete(f"{CLS}/{ids['cls:SBU']}")).status_code == 422
    assert (await admin.patch(f"{CLS}/{ids['cls:SBU']}", json={"code": "UNIT"})).status_code == 422
    made = (await admin.post(CLS, json={"code": "channel", "name": "Channel"})).json()
    assert not made["is_system"]
    assert (await admin.delete(f"{CLS}/{made['id']}")).status_code == 204
