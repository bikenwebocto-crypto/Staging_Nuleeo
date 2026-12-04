// Master switch for owner-plan restrictions (feature gates, the property cap
// and downgrade cleanup). While false, every owner gets every feature on every
// plan, in every environment. Set to true to enforce plans again.
export const OWNER_PLAN_CHECKS_ENABLED: boolean = false;
