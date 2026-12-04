// TODO: temporary while the Banking section is unfinished. Lets an owner add a
// tenant without a payout method (Stripe Connect or IBAN). Remove once Banking
// works. Development only, like bypassPlanLimits below.
export function bypassPayoutCheck(): boolean {
  return process.env.NODE_ENV === "development" && process.env.BYPASS_PAYOUT_CHECK === "true";
}

// Local-development switch that turns off owner-plan restrictions (feature
// gates and the unit cap). Requires NODE_ENV=development, so a deployed
// server ignores the variable even if it is set.
export function bypassPlanLimits(): boolean {
  return process.env.NODE_ENV === "development" && process.env.VITE_BYPASS_PLAN_LIMITS === "true";
}
