// App-level identity, in one place. Rename these when starting a new product from
// this framework; nothing else in src/ hardcodes the product name.
export const APP_NAME = "Nexus CRM";
export const APP_TAGLINE = "Pipeline and sales targets";

// Where a signed-in user lands, and where "back to home" links go.
export const HOME_ROUTE = "/dashboard";

// localStorage key of the persisted session store (stores/session.ts). Change it
// per app so two apps served from one host don't share a persisted user.
export const SESSION_STORAGE_KEY = "nexus-crm-session";
