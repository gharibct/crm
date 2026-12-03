"""Dropped opportunity lines and the per-line disposition on Closed Won (decision 2026-12-02): Won / Dropped /
still in hunt (moved to a new open opportunity)."""

from tests.helpers import API, create_opportunity, line, move

URL = f"{API}/opportunities"


def _code(resp) -> str | None:
    detail = resp.json().get("detail")
    return detail.get("code") if isinstance(detail, dict) else None


async def _three_lines(client, ids, stage: str = "Opportunity Identification") -> tuple[dict, list[dict]]:
    opp = await create_opportunity(client, ids, stage, line_items=[
        line(ids, 60_000, description="Platform"), line(ids, 25_000, sbu="INFRA", product="MAXIMO", description="Licences"),
        line(ids, 15_000, product="SAPS4", description="Support"),
    ])
    return opp, (await client.get(f"{URL}/{opp['id']}/line-items")).json()


def _drop_body(ids, **extra) -> dict:
    return {"reason_id": str(ids["LOSS_REASON:No budget"]), **extra}


async def _win(client, opp_id, ids, **extra):
    return await move(client, opp_id, ids, "Closed Won", **extra)


# --- Drop / restore -------------------------------------------------------------------------------


async def test_drop_line_excludes_it_from_value_and_can_be_restored(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    resp = await seller.post(f"{URL}/{opp['id']}/line-items/{items[1]['id']}/drop", json=_drop_body(seeded_db, remarks="Lost to cloud"))
    assert resp.status_code == 200, resp.text
    dropped = resp.json()[1]
    assert dropped["status"] == "Dropped" and dropped["drop_reason"] == "No budget" and dropped["drop_remarks"] == "Lost to cloud"
    read = (await seller.get(f"{URL}/{opp['id']}")).json()
    assert read["estimated_value"] == 75_000 and read["line_item_count"] == 2
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{items[1]['id']}/drop", json=_drop_body(seeded_db))).status_code == 422

    restored = await seller.post(f"{URL}/{opp['id']}/line-items/{items[1]['id']}/restore")
    assert restored.status_code == 200 and restored.json()[1]["status"] == "Active" and restored.json()[1]["drop_reason"] == ""
    assert (await seller.get(f"{URL}/{opp['id']}")).json()["estimated_value"] == 100_000


async def test_cannot_drop_last_active_line_or_without_reason(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    assert (await seller.post(f"{URL}/{opp['id']}/line-items/{items[0]['id']}/drop", json={})).status_code == 422
    for item in items[:2]:
        assert (await seller.post(f"{URL}/{opp['id']}/line-items/{item['id']}/drop", json=_drop_body(seeded_db))).status_code == 200
    last = await seller.post(f"{URL}/{opp['id']}/line-items/{items[2]['id']}/drop", json=_drop_body(seeded_db))
    assert last.status_code == 422 and _code(last) == "LINE_LAST_ACTIVE"


async def test_dropped_line_survives_a_line_replace(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    await seller.post(f"{URL}/{opp['id']}/line-items/{items[0]['id']}/drop", json=_drop_body(seeded_db))
    keep = [line(seeded_db, 30_000, product="SAPS4", id=items[2]["id"], description="Support v2")]
    resp = await seller.put(f"{URL}/{opp['id']}/line-items", json=keep)
    assert resp.status_code == 200, resp.text
    by_desc = {i["description"]: i for i in resp.json()}
    # The Licences line left out of the list is deleted; the dropped Platform line stays, after the active ones.
    assert set(by_desc) == {"Support v2", "Platform"} and by_desc["Platform"]["status"] == "Dropped"
    assert by_desc["Support v2"]["line_number"] == 1 and by_desc["Platform"]["line_number"] == 2
    assert (await seller.get(f"{URL}/{opp['id']}")).json()["estimated_value"] == 30_000


async def test_drop_is_refused_when_closed_and_for_other_scope(seller, seller2, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    assert (await seller2.post(f"{URL}/{opp['id']}/line-items/{items[0]['id']}/drop", json=_drop_body(seeded_db))).status_code in (403, 404)
    assert (await _win(seller, opp["id"], seeded_db)).status_code == 200
    resp = await seller.post(f"{URL}/{opp['id']}/line-items/{items[0]['id']}/drop", json=_drop_body(seeded_db))
    assert resp.status_code == 422 and _code(resp) == "OPPORTUNITY_CLOSED"


# --- Closed Won dispositions -----------------------------------------------------------------------


async def test_closed_won_with_won_dropped_and_hunt_lines(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db, "Solution Development")
    revenue = {"line_item_id": items[2]["id"], "description": "Support run", "fy_id": str(seeded_db["fy"]),
               "revenue_type_id": str(seeded_db["REVENUE_STREAM:Hardware"]), "period_type": "Month", "period": 10, "amount": 15_000}
    assert (await seller.post(f"{URL}/{opp['id']}/revenue", json=revenue)).status_code == 201
    resp = await _win(seller, opp["id"], seeded_db, line_dispositions=[
        {"line_id": items[1]["id"], "disposition": "dropped", "drop_reason_id": str(seeded_db["LOSS_REASON:No budget"])},
        {"line_id": items[2]["id"], "disposition": "hunt"},
    ], carry_over={"name": "Support follow-up"})
    assert resp.status_code == 200, resp.text
    won = resp.json()
    assert won["stage_type"] == "won" and won["estimated_value"] == 60_000
    assert won["carried_over"]["name"] == "Support follow-up"

    orders = (await seller.get(f"{API}/orders", params={"opportunity_id": opp["id"]})).json()["items"]
    assert len(orders) == 1 and orders[0]["order_value"] == 60_000
    won_lines = (await seller.get(f"{URL}/{opp['id']}/line-items")).json()
    assert [(i["description"], i["status"]) for i in won_lines] == [("Platform", "Active"), ("Licences", "Dropped")]

    new = (await seller.get(f"{URL}/{won['carried_over']['id']}")).json()
    assert new["stage_type"] == "open" and new["sub_stage_name"] == "Solution Development" and new["estimated_value"] == 15_000
    assert new["origin_opportunity_id"] == opp["id"] and new["origin_type"] == "Split"
    moved = (await seller.get(f"{URL}/{new['id']}/line-items")).json()
    assert len(moved) == 1 and moved[0]["scheduled_total"] == 15_000 and moved[0]["line_number"] == 1
    history = (await seller.get(f"{URL}/{new['id']}/history")).json()
    # Shares the pre-close history, not the Closed Won row; then its own "carried over" row.
    assert all(h["to_sub_stage"] != "Closed Won" for h in history)
    assert history[-1]["inherited"] is False and "Carried over" in history[-1]["remarks"]
    assert all(h["inherited"] for h in history[:-1])


async def test_closed_won_without_dispositions_is_unchanged(seller, seeded_db):
    opp, _ = await _three_lines(seller, seeded_db)
    won = (await _win(seller, opp["id"], seeded_db)).json()
    assert won["estimated_value"] == 100_000 and won["carried_over"] is None


async def test_closed_won_disposition_validation(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    reason = str(seeded_db["LOSS_REASON:No budget"])
    cases = [
        [{"line_id": i["id"], "disposition": "dropped", "drop_reason_id": reason} for i in items],  # nothing Won
        [{"line_id": items[0]["id"], "disposition": "dropped"}],  # no reason
        [{"line_id": items[0]["id"], "disposition": "hunt"}],  # hunt without a new opportunity
        [{"line_id": items[0]["id"], "disposition": "won"}, {"line_id": items[0]["id"], "disposition": "won"}],  # duplicate
        [{"line_id": "00000000-0000-0000-0000-000000000000", "disposition": "won"}],  # not a line of this opportunity
    ]
    for dispositions in cases:
        resp = await _win(seller, opp["id"], seeded_db, line_dispositions=dispositions)
        assert resp.status_code == 422 and _code(resp) == "LINE_DISPOSITION_INVALID", resp.text
    # The failures changed nothing: still open, still 3 active lines.
    read = (await seller.get(f"{URL}/{opp['id']}")).json()
    assert read["is_open"] and read["estimated_value"] == 100_000 and read["line_item_count"] == 3

    # A closing stage for the new opportunity is refused, and dispositions only apply to Closed Won.
    resp = await _win(seller, opp["id"], seeded_db, line_dispositions=[{"line_id": items[0]["id"], "disposition": "hunt"}],
                      carry_over={"name": "X", "sub_stage_id": str(seeded_db["stage:Closed Won"])})
    assert resp.status_code == 422
    resp = await move(seller, opp["id"], seeded_db, "Solution Development",
                      line_dispositions=[{"line_id": items[0]["id"], "disposition": "won"}])
    assert resp.status_code == 422 and _code(resp) == "LINE_DISPOSITION_INVALID"


async def test_dropped_lines_do_not_count_in_roll_ups(seller, seeded_db):
    opp, items = await _three_lines(seller, seeded_db)
    before = (await seller.get(f"{URL}/{opp['id']}")).json()
    assert len(before["sbus"]) == 2
    await seller.post(f"{URL}/{opp['id']}/line-items/{items[1]['id']}/drop", json=_drop_body(seeded_db))
    after = (await seller.get(f"{URL}/{opp['id']}")).json()
    assert len(after["sbus"]) == 1 and "Licences" not in " ".join(after["sells"])
