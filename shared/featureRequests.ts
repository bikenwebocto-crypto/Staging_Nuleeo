// Area options for the "Request a feature" page. Shared so the server accepts
// exactly what the client offers.
export const FEATURE_REQUEST_AREAS = [
  "Portfolio & properties",
  "Tenants & rent",
  "Transactions & banking",
  "Cards & transfers",
  "Reports & tools",
  "Users & access",
  "Other",
] as const;

export type FeatureRequestArea = (typeof FEATURE_REQUEST_AREAS)[number];
