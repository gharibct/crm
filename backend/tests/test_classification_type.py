"""Classification Type (decision 2026-12-02): a classification lists the Type values its values may take (CSV) and each
value records one in the master screen (Product: IP / 3rd Party). Required on create, validated when sent."""

from tests.helpers import API

CLS = f"{API}/sales-structure/classifications"
VAL = f"{API}/sales-structure/values"


async def _product(admin, ids) -> dict:
    return next(c for c in (await admin.get(f"{API}/sales-structure")).json()["classifications"] if c["id"] == str(ids["cls:PRODUCT"]))


async def test_product_has_ip_and_third_party(admin, seeded_db):
    assert (await _product(admin, seeded_db))["type_options"] == "IP,3rd Party"


async def test_csv_is_normalised_and_can_be_cleared(admin, seeded_db):
    made = (await admin.post(CLS, json={"code": "channel", "name": "Channel", "type_options": " Direct , partner,direct,, "})).json()
    assert made["type_options"] == "Direct,partner"
    cleared = (await admin.patch(f"{CLS}/{made['id']}", json={"type_options": " , "})).json()
    assert cleared["type_options"] is None


async def test_type_required_and_validated_on_create(admin, seeded_db):
    url = f"{CLS}/{seeded_db['cls:PRODUCT']}/values"
    assert (await admin.post(url, json={"code": "NEWP", "name": "New product"})).status_code == 422
    assert (await admin.post(url, json={"code": "NEWP", "name": "New product", "value_type": "Partner"})).status_code == 422
    ok = await admin.post(url, json={"code": "NEWP", "name": "New product", "value_type": "3rd party"})
    assert ok.status_code == 201 and ok.json()["value_type"] == "3rd Party"  # stored in the option's spelling


async def test_classification_without_types_rejects_one(admin, seeded_db):
    url = f"{CLS}/{seeded_db['cls:VERTICAL']}/values"
    assert (await admin.post(url, json={"code": "X1", "name": "X1", "value_type": "IP"})).status_code == 422
    assert (await admin.post(url, json={"code": "X1", "name": "X1"})).status_code == 201


async def test_update_validates_type_only_when_sent(admin, seeded_db):
    url = f"{CLS}/{seeded_db['cls:PRODUCT']}/values"
    value = (await admin.post(url, json={"code": "NEWP", "name": "New product", "value_type": "IP"})).json()
    assert (await admin.patch(f"{VAL}/{value['id']}", json={"is_active": False})).status_code == 200  # no Type sent
    assert (await admin.patch(f"{VAL}/{value['id']}", json={"value_type": ""})).status_code == 422
    assert (await admin.patch(f"{VAL}/{value['id']}", json={"value_type": "3rd Party"})).json()["value_type"] == "3rd Party"


async def test_option_still_in_use_cannot_be_removed(admin, seeded_db):
    url = f"{CLS}/{seeded_db['cls:PRODUCT']}/values"
    await admin.post(url, json={"code": "NEWP", "name": "New product", "value_type": "3rd Party"})
    assert (await admin.patch(f"{CLS}/{seeded_db['cls:PRODUCT']}", json={"type_options": "IP"})).status_code == 409
    assert (await admin.patch(f"{CLS}/{seeded_db['cls:PRODUCT']}", json={"type_options": "IP,3rd Party,Open source"})).status_code == 200


async def test_only_admins_set_types(seller, seeded_db):
    assert (await seller.patch(f"{CLS}/{seeded_db['cls:PRODUCT']}", json={"type_options": "A,B"})).status_code in (401, 403)
