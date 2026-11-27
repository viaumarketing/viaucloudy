/** Leaves the app for a payment provider page (Stripe Checkout / Billing Portal). Its own module so tests can mock it. */
export function navigateExternal(url: string) {
  window.location.assign(url);
}
