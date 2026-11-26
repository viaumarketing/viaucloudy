import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeMe } from '../../../test/fixtures';
import { navigation, setLocation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { SessionEvents } from './session-events';

describe('<SessionEvents>', () => {
  it('tells the user when the session expires and offers to sign in again', async () => {
    setLocation('/plans?ref=email');
    const { session, findByText } = renderApp(<SessionEvents />, { me: makeMe() });
    await act(() => session.bootstrap());
    // The refresh was rejected: the api-client cleared the tokens and reported the expiry.
    await act(async () => {
      await session.api.http.clearTokens();
      await session.handleSessionExpired();
    });
    expect(await findByText('Your session expired')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(navigation.router.push).toHaveBeenCalledWith(
      '/login?next=%2Fplans%3Fref%3Demail&notice=session_expired',
    );
  });

  it('stays quiet on an explicit sign-out', async () => {
    setLocation('/plans');
    const { session } = renderApp(<SessionEvents />, { me: makeMe() });
    await act(() => session.bootstrap());
    await act(() => session.signOut());
    expect(screen.queryByText('Your session expired')).not.toBeInTheDocument();
  });
});
