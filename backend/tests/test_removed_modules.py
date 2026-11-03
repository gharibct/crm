"""The pre-V1 modules (separate Leads, Sales Interests, Opportunities, the sales org
tree, business dimensions and the old analytics) are gone: their API paths 404."""

import pytest


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/leads"),
        ("post", "/api/v1/leads"),
        ("get", "/api/v1/leads/summary"),
        ("get", "/api/v1/interests"),
        ("get", "/api/v1/opportunities"),
        ("get", "/api/v1/opportunities/export"),
        ("get", "/api/v1/org"),
        ("get", "/api/v1/analytics/pipeline"),
        ("post", "/api/v1/config/dimensions"),
        ("post", "/api/v1/config/stages"),
    ],
)
async def test_old_endpoints_are_gone(admin, method, path):
    resp = await getattr(admin, method)(path, **({"json": {}} if method == "post" else {}))
    assert resp.status_code in (404, 405), (path, resp.status_code)


async def test_old_attachment_entity_types_are_gone(admin, seeded_db):
    for kind in ("lead", "interest", "opportunity"):
        assert (await admin.get(f"/api/v1/attachments/{kind}/{seeded_db['account']}")).status_code == 404
