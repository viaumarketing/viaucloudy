import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defaultPlans,
  emptyLegal,
  freePlan,
  makeSubscription,
  PLAN_IDS,
  premiumPlan,
  standardPlan,
  systemInfo,
} from '../../../test/billing-fixtures';
import { FakeApi, Reply } from '../../../test/fake-api';
import { kidsProfile, makeMe, teenProfile } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { ChangePlanDialog } from './change-plan-dialog';
import { CheckoutSuccess } from './checkout-result';
import { MembershipCard } from './membership-card';
import * as navigate from './navigate';
import { PlansView } from './plans-view';

const storefrontApi = ({
  billingEnabled = false,
  plans = defaultPlans(),
  subscription = null as ReturnType<typeof makeSubscription> | null,
} = {}) =>
  new FakeApi()
    .on('GET', '/system/info', () => systemInfo({ billingEnabled }))
    .on('GET', '/system/legal', () => ({ ...emptyLegal(), operatorName: 'Cloud Nine Media', contactEmail: 'help@cloudnine.test' }))
    .on('GET', '/plans', () => plans)
    .on('GET', '/billing/subscription', () => subscription);

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('<PlansView>', () => {
  it('sends signed-out visitors to sign-up with the chosen plan', async () => {
    renderApp(<PlansView />, { api: storefrontApi() });
    const card = (await screen.findByRole('heading', { name: 'Premium', level: 2 })).closest('article')!;
    expect(within(card).getByRole('link', { name: 'Choose Premium' })).toHaveAttribute('href', '/signup?plan=premium');
    expect(screen.getByText('Most popular')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Compare plans' })).toBeInTheDocument();
  });

  it('explains politely that online payment is not available when billing is off', async () => {
    const api = storefrontApi();
    renderApp(<PlansView />, { api, me: makeMe({ profile: null, entitlements: { active: false } }) });
    expect(await screen.findByText('Online payment isn’t available yet', { selector: 'p, h2, div, span' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Premium' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/To get the Premium plan, contact Cloud Nine Media at help@cloudnine.test/);
    expect(within(dialog).getByRole('link', { name: /email us/i })).toHaveAttribute(
      'href',
      'mailto:help@cloudnine.test?subject=Premium%20plan',
    );
    expect(api.calls.some((c) => c.path === '/billing/checkout')).toBe(false);
  });

  it('only promises online cancellation while online payments are on', async () => {
    renderApp(<PlansView />, { api: storefrontApi() });
    expect(await screen.findByRole('heading', { name: 'Change anytime', level: 3 })).toBeInTheDocument();
    await screen.findByText('Online payment isn’t available yet', { selector: 'p, h2, div, span' });
    expect(screen.queryByRole('heading', { name: 'No commitment' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Cancel online/)).not.toBeInTheDocument();
  });

  it('reassures that plans can be cancelled online when payments are on', async () => {
    renderApp(<PlansView />, { api: storefrontApi({ billingEnabled: true }) });
    expect(await screen.findByRole('heading', { name: 'No commitment', level: 3 })).toBeInTheDocument();
    expect(screen.getByText(/Cancel online and keep watching/)).toBeInTheDocument();
  });

  it('shows owners where to set up payments', async () => {
    renderApp(<PlansView />, { api: storefrontApi(), me: makeMe({ role: 'owner' }) });
    expect(await screen.findByRole('link', { name: 'Payment settings' })).toHaveAttribute('href', '/admin/settings#payments');
  });

  it('starts Stripe Checkout and leaves for the returned URL', async () => {
    const go = vi.spyOn(navigate, 'navigateExternal').mockImplementation(() => undefined);
    const api = storefrontApi({ billingEnabled: true }).on('POST', '/billing/checkout', () => ({
      url: 'https://checkout.stripe.test/c/session_1',
    }));
    renderApp(<PlansView next="/title/abc" />, { api, me: makeMe({ profile: null, entitlements: { active: false } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Basic' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://checkout.stripe.test/c/session_1'));
    expect(api.calls.find((c) => c.path === '/billing/checkout')?.body).toEqual({ planId: PLAN_IDS.basic });
    expect(window.sessionStorage.getItem('viaucloudy.checkout-next')).toBe('/title/abc');
  });

  it('activates a free plan without Stripe and continues to the confirmation', async () => {
    const api = storefrontApi({ plans: [freePlan(), ...defaultPlans()] }).on('POST', '/billing/checkout', () => ({
      url: 'http://localhost:3000/account?subscribed=1',
    }));
    renderApp(<PlansView />, { api, me: makeMe({ profile: null, entitlements: { active: false } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Start for free' }));
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/checkout/success?plan=free'));
  });

  it('continues with the plan picked before signing up, dropping ?continue before leaving for Stripe', async () => {
    setLocation('/plans?plan=premium&continue=1');
    // Where the browser is when it leaves: Back from Stripe returns to this entry, which must not continue again
    // (that started a second checkout and sent the customer straight back to Stripe).
    let leftFrom: string | null = null;
    const go = vi.spyOn(navigate, 'navigateExternal').mockImplementation(() => {
      leftFrom = `${window.location.pathname}${window.location.search}`;
    });
    const api = storefrontApi({ billingEnabled: true }).on('POST', '/billing/checkout', () => ({
      url: 'https://checkout.stripe.test/c/session_2',
    }));
    renderApp(<PlansView preselect="premium" autoContinue />, {
      api,
      me: makeMe({ profile: null, entitlements: { active: false } }),
    });
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://checkout.stripe.test/c/session_2'));
    expect(leftFrom).toBe('/plans?plan=premium');
    expect(api.calls.filter((c) => c.path === '/billing/checkout')).toHaveLength(1);
    expect(screen.getByText('Your pick')).toBeInTheDocument();
  });

  it('turns the "redirecting" spinner off when the page is restored from the back/forward cache', async () => {
    vi.spyOn(navigate, 'navigateExternal').mockImplementation(() => undefined);
    const api = storefrontApi({ billingEnabled: true }).on('POST', '/billing/checkout', () => ({
      url: 'https://checkout.stripe.test/c/session_4',
    }));
    renderApp(<PlansView />, { api, me: makeMe({ profile: null, entitlements: { active: false } }) });
    const choose = await screen.findByRole('button', { name: 'Choose Basic' });
    await userEvent.click(choose);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose Premium' })).toBeDisabled());
    // Back from Stripe: the browser restores the page as it left it.
    const restored = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(restored, 'persisted', { value: true });
    act(() => {
      window.dispatchEvent(restored);
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Choose Premium' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Choose Basic' })).toBeEnabled();
  });

  it('badges the current plan and reviews a change before making it', async () => {
    const subscription = makeSubscription({ plan: standardPlan() });
    const api = storefrontApi({ billingEnabled: true, subscription }).on('POST', '/billing/change-plan', ({ body }) => {
      expect(body).toEqual({ planId: PLAN_IDS.premium });
      return makeSubscription({ plan: premiumPlan() });
    });
    renderApp(<PlansView />, { api, me: makeMe() });
    expect((await screen.findAllByText('Your plan')).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Manage your plan' })).toHaveAttribute('href', '/account#membership');
    await userEvent.click(screen.getByRole('button', { name: 'Switch to Premium' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch from Standard to Premium?' });
    expect(dialog).toHaveTextContent('$6.00 more per month');
    expect(dialog).toHaveTextContent('4K Ultra HD (2160p)');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Premium' }));
    expect(await screen.findByText('You’re on Premium now')).toBeInTheDocument();
  });

  it('keeps kids profiles away from plan changes', async () => {
    renderApp(<PlansView />, { api: storefrontApi({ billingEnabled: true }), me: makeMe({ profile: kidsProfile() }) });
    expect(await screen.findByText('Plans are managed from a grown-up profile')).toBeInTheDocument();
    const links = await screen.findAllByRole('link', { name: 'Switch profile to choose' });
    expect(links[0]).toHaveAttribute('href', '/profiles?next=%2Fplans');
    expect(screen.queryByRole('button', { name: /^Choose / })).not.toBeInTheDocument();
  });

  it('keeps teen (below 18+) profiles away from plan changes too', async () => {
    renderApp(<PlansView />, { api: storefrontApi({ billingEnabled: true }), me: makeMe({ profile: teenProfile() }) });
    expect(await screen.findByText('Plans are managed from a grown-up profile')).toBeInTheDocument();
    expect((await screen.findAllByRole('link', { name: 'Switch profile to choose' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Choose / })).not.toBeInTheDocument();
  });

  it('does not offer a plan switch during a free trial', async () => {
    const subscription = makeSubscription({ status: 'trialing', plan: standardPlan() });
    renderApp(<PlansView />, { api: storefrontApi({ billingEnabled: true, subscription }), me: makeMe() });
    const buttons = await screen.findAllByRole('button', { name: 'Available after your trial' });
    for (const button of buttons) expect(button).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Switch to Premium' })).not.toBeInTheDocument();
  });

  it('offers a retry when the plans fail to load', async () => {
    let fail = true;
    const api = storefrontApi().on('GET', '/plans', () => {
      if (fail) throw Reply.error(500, 'internal_error');
      return defaultPlans();
    });
    renderApp(<PlansView />, { api });
    expect(await screen.findByText('We couldn’t load the plans')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Basic', level: 2 })).toBeInTheDocument();
  });
});

describe('<MembershipCard>', () => {
  it('shows plan, price, status and next billing date', async () => {
    renderApp(<MembershipCard />, { api: storefrontApi({ billingEnabled: true, subscription: makeSubscription() }), me: makeMe() });
    expect(await screen.findByText('Standard')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('$13.99/month')).toBeInTheDocument();
    // A payment is an amount, not a price with an interval ("$13.99/mo on …" read oddly).
    expect(screen.getByText('Next payment of $13.99 on Dec 24, 2026.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Manage billing' })).toBeInTheDocument();
  });

  it('lists the three plan facts one per row on phones, as three tiles from sm up', async () => {
    renderApp(<MembershipCard />, { api: storefrontApi({ billingEnabled: true, subscription: makeSubscription() }), me: makeMe() });
    const label = await screen.findByText('Screens at a time');
    const list = label.closest('dl')!;
    expect(list.children).toHaveLength(3);
    // A 2-column grid on phones left an empty cell next to the third fact.
    expect(list.className).not.toMatch(/(^|\s)grid-cols-2/);
    expect(list).toHaveClass('sm:grid-cols-3');
  });

  it('cancels at period end after confirmation, then offers to resume', async () => {
    let subscription = makeSubscription();
    const api = storefrontApi({ billingEnabled: true })
      .on('GET', '/billing/subscription', () => subscription)
      .on('POST', '/billing/cancel', () => {
        subscription = { ...subscription, cancelAtPeriodEnd: true };
        return subscription;
      })
      .on('POST', '/billing/resume', () => {
        subscription = { ...subscription, cancelAtPeriodEnd: false };
        return subscription;
      });
    renderApp(<MembershipCard />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel plan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel your Standard plan?' });
    expect(dialog).toHaveTextContent('You can keep watching until Dec 24, 2026');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel plan' }));
    expect(await screen.findByText('Cancelled — you can keep watching until Dec 24, 2026.')).toBeInTheDocument();
    expect(screen.getByText('Ending')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep my plan' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/billing/resume')).toBe(true));
    expect(await screen.findByRole('button', { name: 'Cancel plan' })).toBeInTheDocument();
  });

  it('opens the billing portal', async () => {
    const go = vi.spyOn(navigate, 'navigateExternal').mockImplementation(() => undefined);
    const api = storefrontApi({ billingEnabled: true, subscription: makeSubscription() }).on('POST', '/billing/portal', () => ({
      url: 'https://billing.stripe.test/p/session_3',
    }));
    renderApp(<MembershipCard />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Manage billing' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://billing.stripe.test/p/session_3'));
  });

  it('changes plan through the plan picker, showing what changes', async () => {
    const api = storefrontApi({ billingEnabled: true, subscription: makeSubscription() }).on(
      'POST',
      '/billing/change-plan',
      () => makeSubscription({ plan: premiumPlan() }),
    );
    renderApp(<MembershipCard />, { api, me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Change plan' }));
    await userEvent.click(await screen.findByRole('radio', { name: /Premium/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch from Standard to Premium?' });
    expect(within(dialog).getByText('Screens at a time')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Premium' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/billing/change-plan')).toBe(true));
  });

  it('explains a complimentary plan and ends it right away on cancel', async () => {
    const subscription = makeSubscription({ provider: 'manual', plan: premiumPlan(), currentPeriodEnd: null });
    renderApp(<MembershipCard />, { api: storefrontApi({ subscription }), me: makeMe() });
    expect(await screen.findByText('Complimentary')).toBeInTheDocument();
    expect(screen.getByText('Included with no end date — nothing to pay.')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'help@cloudnine.test' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel plan' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Your complimentary plan ends right away');
  });

  it('shows kids profiles the plan without billing actions', async () => {
    renderApp(<MembershipCard />, {
      api: storefrontApi({ billingEnabled: true, subscription: makeSubscription() }),
      me: makeMe({ profile: kidsProfile() }),
    });
    expect(await screen.findByText('Plan changes need a grown-up')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
  });

  it('shows teen (below 18+) profiles the plan without billing actions', async () => {
    renderApp(<MembershipCard />, {
      api: storefrontApi({ billingEnabled: true, subscription: makeSubscription() }),
      me: makeMe({ profile: teenProfile() }),
    });
    expect(await screen.findByText('Plan changes need a grown-up')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();
  });

  it('disables "Change plan" during a free trial and while a payment is overdue', async () => {
    const trial = makeSubscription({ status: 'trialing', trialEnd: '2026-12-10T00:00:00.000Z' });
    const { unmount } = renderApp(<MembershipCard />, {
      api: storefrontApi({ billingEnabled: true, subscription: trial }),
      me: makeMe(),
    });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeDisabled();
    expect(screen.getByText('Changing your plan is available once your free trial ends.')).toBeInTheDocument();
    // Cancelling the trial stays possible.
    expect(screen.getByRole('button', { name: 'Cancel plan' })).toBeEnabled();
    unmount();

    renderApp(<MembershipCard />, {
      api: storefrontApi({ billingEnabled: true, subscription: makeSubscription({ status: 'past_due' }) }),
      me: makeMe(),
    });
    expect(await screen.findByRole('button', { name: 'Change plan' })).toBeDisabled();
    expect(screen.getByText('You can change your plan once the missed payment has gone through.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Manage billing' })).toBeEnabled();
  });

  it('describes a trial with the first payment amount', async () => {
    const subscription = makeSubscription({ status: 'trialing', trialEnd: '2026-12-10T00:00:00.000Z' });
    renderApp(<MembershipCard />, { api: storefrontApi({ billingEnabled: true, subscription }), me: makeMe() });
    expect(await screen.findByText('Free trial until Dec 10, 2026. Your first payment of $13.99 is due then.')).toBeInTheDocument();
  });

  it('says once (not twice) that a payment failed, and where to fix it', async () => {
    const subscription = makeSubscription({ status: 'past_due' });
    renderApp(<MembershipCard />, { api: storefrontApi({ billingEnabled: true, subscription }), me: makeMe() });
    expect(await screen.findByText('We couldn’t take your last payment')).toBeInTheDocument();
    expect(await screen.findByText(/under Manage billing/)).toBeInTheDocument();
    expect(screen.getAllByText(/couldn’t take your last payment/)).toHaveLength(1);
    expect(screen.getByText('Payment overdue')).toBeInTheDocument(); // the status badge
  });

  it('keeps the plan picker a controlled radio group (no React warning)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    renderApp(<MembershipCard />, { api: storefrontApi({ billingEnabled: true, subscription: makeSubscription() }), me: makeMe() });
    await userEvent.click(await screen.findByRole('button', { name: 'Change plan' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await userEvent.click(await screen.findByRole('radio', { name: /Premium/ }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    const warnings = [...error.mock.calls, ...warn.mock.calls]
      .flat()
      .filter((arg) => typeof arg === 'string' && /uncontrolled to controlled/.test(arg));
    expect(warnings).toEqual([]);
  });

  it('invites accounts without a plan to choose one', async () => {
    renderApp(<MembershipCard />, { api: storefrontApi(), me: makeMe({ entitlements: { active: false } }) });
    expect(await screen.findByText('No active plan')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose a plan' })).toHaveAttribute('href', '/plans');
  });
});

describe('<ChangePlanDialog>', () => {
  it('explains a declined upgrade payment (402) and offers to update the payment method', async () => {
    const go = vi.spyOn(navigate, 'navigateExternal').mockImplementation(() => undefined);
    const message =
      'The payment for the new plan did not go through, so your plan was not changed. Update your payment method in the billing portal and try again.';
    const api = storefrontApi({ billingEnabled: true, subscription: makeSubscription() })
      .on('POST', '/billing/change-plan', () => {
        throw Reply.error(402, 'payment_required', message);
      })
      .on('POST', '/billing/portal', () => ({ url: 'https://billing.stripe.test/p/session_9' }));
    renderApp(
      <ChangePlanDialog subscription={makeSubscription()} target={premiumPlan()} onOpenChange={() => undefined} />,
      { api, me: makeMe() },
    );
    const dialog = await screen.findByRole('dialog', { name: 'Switch from Standard to Premium?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Premium' }));
    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update payment method' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://billing.stripe.test/p/session_9'));
  });

  it('shows why the server refused a change (409), without a payment action', async () => {
    const api = storefrontApi({ billingEnabled: true, subscription: makeSubscription() }).on(
      'POST',
      '/billing/change-plan',
      () => {
        throw Reply.error(409, 'conflict', 'You can change your plan once your free trial has ended.');
      },
    );
    renderApp(
      <ChangePlanDialog subscription={makeSubscription()} target={premiumPlan()} onOpenChange={() => undefined} />,
      { api, me: makeMe() },
    );
    const dialog = await screen.findByRole('dialog', { name: 'Switch from Standard to Premium?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Switch to Premium' }));
    expect(await within(dialog).findByText('You can change your plan once your free trial has ended.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Update payment method' })).not.toBeInTheDocument();
  });
});

describe('<CheckoutSuccess>', () => {
  it('waits for the subscription to become active, then continues to the profiles', async () => {
    let calls = 0;
    const api = storefrontApi().on('GET', '/billing/subscription', () => {
      calls += 1;
      return calls < 2 ? null : makeSubscription({ status: 'trialing', trialEnd: '2026-12-10T00:00:00.000Z' });
    });
    renderApp(<CheckoutSuccess />, { api, me: makeMe({ profile: null, entitlements: { active: false } }) });
    expect(await screen.findByText('Confirming your subscription…')).toBeInTheDocument();
    expect(await screen.findByText(/You’re all set/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/with a free trial until Dec 10, 2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose who’s watching' })).toHaveAttribute('href', '/profiles');
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/profiles'), { timeout: 6000 });
  }, 15_000);

  it('tells owners and admins they need no plan instead of waiting forever', async () => {
    renderApp(<CheckoutSuccess />, { api: storefrontApi(), me: makeMe({ role: 'owner', profile: null }) });
    expect(await screen.findByRole('heading', { name: 'No plan needed' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage plans' })).toHaveAttribute('href', '/admin/plans');
    expect(screen.queryByText('Confirming your subscription…')).not.toBeInTheDocument();
  });
});
