// App-level identity, in one place. Rename these when starting a new product from
// this framework; nothing else in src/ hardcodes the product name.
export const APP_NAME = "CRMpulse";
export const APP_TAGLINE = "Sales pipeline, activities and targets";

// Where a signed-in user lands, and where "back to home" links go.
export const HOME_ROUTE = "/home";

// localStorage key of the persisted session store (stores/session.ts). Change it
// per app so two apps served from one host don't share a persisted user.
export const SESSION_STORAGE_KEY = "nexus-crm-session";

// Redesign: show feedback toasts as the prominent top-centre glass toast. Set false for compact
// solid-colour toasts in the corner.
export const PROMINENT_CENTER_TOAST = true;

// Ask CRMpulse (docs/AI_ASSISTANT.md): false hides every assistant element and skips its status call. The server's
// AI_ENABLED, the Administration switch and the assistant.ask permission must also allow it.
export const ASSISTANT_UI_ENABLED = true;
