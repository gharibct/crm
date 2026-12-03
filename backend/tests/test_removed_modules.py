"""Removed modules are gone: the pre-V1 Sales Interests, sales org tree, business dimensions and old analytics,
and the unified Sales Initiative (split into Leads and Opportunities on 2026-11-27). Their API paths 404."""

import pytest


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/interests"),
        ("get", "/api/v1/initiatives"),
        ("post", "/api/v1/initiatives"),
        ("get", "/api/v1/initiatives/summary"),
        ("get", "/api/v1/dashboards/initiative-funnel"),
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
    for kind in ("interest", "initiative"):
        assert (await admin.get(f"/api/v1/attachments/{kind}/{seeded_db['account']}")).status_code == 404
