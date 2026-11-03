from fastapi import APIRouter

from app.api.v1.endpoints import (
    accounts,
    analytics,
    attachments,
    config,
    engagement,
    history,
    initiatives,
    notifications,
    orders,
    sales_structure,
    targets,
    users,
)

api_router = APIRouter()
# Register every endpoint module here. Auth is mounted separately in app/main.py
# because /auth/* must stay reachable without a session.
api_router.include_router(users.router)
api_router.include_router(notifications.router)
api_router.include_router(config.router)
api_router.include_router(sales_structure.router)
api_router.include_router(accounts.router)
api_router.include_router(initiatives.router)
api_router.include_router(orders.router)
api_router.include_router(engagement.router)
api_router.include_router(targets.router)
api_router.include_router(analytics.router)
api_router.include_router(history.router)
api_router.include_router(attachments.router)
