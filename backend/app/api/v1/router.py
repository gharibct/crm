from fastapi import APIRouter

from app.api.v1.endpoints import (
    access_admin,
    access_history,
    accounts,
    agents,
    analysis,
    analytics,
    assistant,
    attachments,
    config,
    engagement,
    exports,
    history,
    home,
    lead_analysis,
    leads,
    mcp,
    notifications,
    opportunities,
    orders,
    ownership,
    roles,
    sales_structure,
    targets,
    users,
)

api_router = APIRouter()
# Register every endpoint module here. Auth is mounted separately in app/main.py
# because /auth/* must stay reachable without a session.
api_router.include_router(users.router)
api_router.include_router(roles.router)
api_router.include_router(access_admin.router)
api_router.include_router(access_history.router)
api_router.include_router(notifications.router)
api_router.include_router(config.router)
api_router.include_router(sales_structure.router)
api_router.include_router(accounts.router)
api_router.include_router(leads.router)
api_router.include_router(opportunities.router)
api_router.include_router(orders.router)
api_router.include_router(ownership.router)
api_router.include_router(engagement.router)
api_router.include_router(targets.router)
api_router.include_router(analytics.router)
api_router.include_router(analysis.router)
api_router.include_router(lead_analysis.router)
api_router.include_router(history.router)
api_router.include_router(home.router)
api_router.include_router(attachments.router)
api_router.include_router(exports.router)
api_router.include_router(assistant.router)
api_router.include_router(mcp.router)
api_router.include_router(agents.router)
