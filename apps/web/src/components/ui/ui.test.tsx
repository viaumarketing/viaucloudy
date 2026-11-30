import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Link from 'next/link';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, renderUi } from '../../../test/render';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  FormField,
  IconButton,
  Input,
  Kbd,
  LoadMore,
  Pagination,
  PasswordInput,
  RadioGroup,
  Select,
  Sheet,
  SheetContent,
  SheetTrigger,
  Skeleton,
  Spinner,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToastStore,
  Tooltip,
  useToast,
  type DataTableColumn,
} from './index';

describe('Button', () => {
  it('is a non-submitting button by default and fires onClick', async () => {
    const onClick = vi.fn();
    renderUi(<Button onClick={onClick}>Play</Button>);
    const button = screen.getByRole('button', { name: 'Play' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('shows progress while loading and ignores clicks', async () => {
    const onClick = vi.fn();
    renderUi(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: /save/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders a link with button styles via asChild', () => {
    renderUi(
      <Button asChild variant="secondary">
        <Link href="/plans">See plans</Link>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'See plans' });
    expect(link).toHaveAttribute('href', '/plans');
    expect(link.className).toContain('inline-flex');
  });

  it('applies variant and size classes and merges className', () => {
    renderUi(
      <Button variant="danger" size="sm" className="px-10">
        Delete
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button.className).toContain('bg-danger');
    expect(button.className).toContain('px-10');
    expect(button.className).not.toContain('px-3');
  });
});

describe('IconButton', () => {
  it('has an accessible name and a tooltip on focus', async () => {
    renderUi(<IconButton label="Search" icon={<svg />} />);
    const button = screen.getByRole('button', { name: 'Search' });
    await userEvent.tab();
    expect(button).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Search');
  });
});

describe('FormField + inputs', () => {
  it('labels the control and announces the error', () => {
    renderUi(
      <FormField label="Email" description="We never share it." error="Enter a valid email address." required>
        <Input type="email" defaultValue="robin@" />
      </FormField>,
    );
    const input = screen.getByLabelText(/email/i);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAccessibleDescription(/we never share it\. enter a valid email address\./i);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address.');
  });

  it('keeps a native `required` on inputs and textareas (constraint validation still works)', () => {
    renderUi(
      <form>
        <Input aria-label="Name" required />
        <Textarea aria-label="Message" required />
        <Input aria-label="Nickname" />
      </form>,
    );
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name).toHaveAttribute('required');
    expect(name.validity.valueMissing).toBe(true);
    expect(screen.getByLabelText('Message')).toHaveAttribute('required');
    expect(screen.getByLabelText('Nickname')).not.toHaveAttribute('required');
  });

  it('describes the control with its help text when valid', () => {
    renderUi(
      <FormField label="Bio" description="Optional.">
        <Textarea />
      </FormField>,
    );
    const textarea = screen.getByLabelText('Bio');
    expect(textarea).not.toHaveAttribute('aria-invalid');
    expect(textarea).toHaveAccessibleDescription('Optional.');
  });

  it('wires a checkbox and a switch rendered inside a field to its label and error', () => {
    renderUi(
      <>
        <FormField label="Newsletter" description="Monthly." error="Choose one.">
          <Checkbox />
        </FormField>
        <FormField label="Autoplay previews" description="On the home page.">
          <Switch />
        </FormField>
      </>,
    );
    const box = screen.getByRole('checkbox', { name: 'Newsletter' });
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription('Monthly. Choose one.');
    const toggle = screen.getByRole('switch', { name: 'Autoplay previews' });
    expect(toggle).toHaveAccessibleDescription('On the home page.');
    expect(toggle).not.toHaveAttribute('aria-invalid');
  });

  it('adds extra descriptions to a checkbox and forwards its ref', () => {
    const ref = createRef<HTMLButtonElement>();
    renderUi(
      <>
        <Checkbox ref={ref} label="I agree" description="Required." aria-describedby="terms-error" invalid />
        <p id="terms-error">Please accept the terms.</p>
      </>,
    );
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    expect(ref.current).toBe(box);
    expect(box).toHaveAccessibleDescription('Required. Please accept the terms.');
    expect(box).toHaveAttribute('aria-invalid', 'true');
  });

  it('reveals and hides a password', async () => {
    renderUi(
      <FormField label="Password">
        <PasswordInput defaultValue="secret-words" />
      </FormField>,
    );
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    // Same name, state in aria-pressed (a toggle that also renamed itself would read "Hide password, pressed").
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'password');
  });
});

describe('Checkbox, Switch, RadioGroup', () => {
  it('toggles a checkbox from its label and the keyboard', async () => {
    const onChange = vi.fn();
    renderUi(<Checkbox label="I agree" onCheckedChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    await userEvent.click(screen.getByText('I agree'));
    expect(onChange).toHaveBeenLastCalledWith(true);
    box.focus();
    await userEvent.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('switches on and off', async () => {
    const onChange = vi.fn();
    renderUi(<Switch label="Kids profile" description="Simpler home" onCheckedChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Kids profile' });
    expect(toggle).toHaveAccessibleDescription('Simpler home');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('moves between radio options with arrow keys', async () => {
    const onChange = vi.fn();
    renderUi(
      <RadioGroup
        aria-label="Quality"
        defaultValue="hd"
        onValueChange={onChange}
        options={[
          { value: 'sd', label: 'SD' },
          { value: 'hd', label: 'HD' },
          { value: 'uhd', label: '4K', disabled: true },
        ]}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Quality' });
    expect(within(group).getByRole('radio', { name: 'HD' })).toBeChecked();
    await userEvent.click(within(group).getByRole('radio', { name: 'SD' }));
    expect(onChange).toHaveBeenCalledWith('sd');
    expect(within(group).getByRole('radio', { name: '4K' })).toBeDisabled();
  });
});

describe('Select', () => {
  it('opens with the keyboard and picks an option', async () => {
    function Harness() {
      const [value, setValue] = useState('18');
      return (
        <FormField label="Maturity">
          <Select
            value={value}
            onValueChange={setValue}
            options={[
              { value: '7', label: 'Older kids (7+)' },
              { value: '18', label: 'Adults (18+)' },
            ]}
          />
        </FormField>
      );
    }
    renderUi(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Maturity' });
    expect(trigger).toHaveTextContent('Adults (18+)');
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    const option = await screen.findByRole('option', { name: 'Older kids (7+)' });
    await userEvent.click(option);
    await waitFor(() => expect(trigger).toHaveTextContent('Older kids (7+)'));
  });
});

describe('Dialog, ConfirmDialog, Sheet', () => {
  it('opens a modal, traps focus and closes with Escape back on the trigger', async () => {
    renderUi(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Edit</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Change the name.</DialogDescription>
          <Input aria-label="Name" />
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Edit' });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Edit profile' });
    expect(dialog).toHaveAccessibleDescription('Change the name.');
    // The page behind is scroll-locked, so a tall panel must scroll itself (phones).
    expect(dialog).toHaveClass('overflow-y-auto', 'max-h-[calc(100dvh-2rem)]');
    await userEvent.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('confirms a destructive action', async () => {
    const onConfirm = vi.fn();
    renderUi(
      <ConfirmDialog
        open
        onOpenChange={() => undefined}
        title="Delete Robin?"
        variant="danger"
        confirmLabel="Delete"
        onConfirm={onConfirm}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete Robin?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('slides a sheet in with a title for screen readers', async () => {
    renderUi(
      <Sheet>
        <SheetTrigger asChild>
          <Button>Menu</Button>
        </SheetTrigger>
        <SheetContent title="Navigation" side="left">
          <a href="/plans">Plans</a>
        </SheetContent>
      </Sheet>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const sheet = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(within(sheet).getByRole('link', { name: 'Plans' })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('DropdownMenu', () => {
  it('opens from the keyboard and runs an item', async () => {
    const onSignOut = vi.fn();
    renderUi(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Account</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem asChild>
            <a href="/account">Settings</a>
          </DropdownMenuItem>
          <DropdownMenuItem variant="danger" onSelect={onSignOut}>
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    screen.getByRole('button', { name: 'Account' }).focus();
    await userEvent.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', '/account');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

describe('Tabs and Tooltip', () => {
  it('switches tabs with arrow keys', async () => {
    renderUi(
      <Tabs defaultValue="episodes">
        <TabsList aria-label="Title sections">
          <TabsTrigger value="episodes">Episodes</TabsTrigger>
          <TabsTrigger value="similar">More like this</TabsTrigger>
        </TabsList>
        <TabsContent value="episodes">Episode list</TabsContent>
        <TabsContent value="similar">Similar titles</TabsContent>
      </Tabs>,
    );
    screen.getByRole('tab', { name: 'Episodes' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'More like this' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Similar titles');
  });

  it('shows a tooltip on hover', async () => {
    renderUi(
      <Tooltip content="Add to My List">
        <button type="button">+</button>
      </Tooltip>,
    );
    await userEvent.hover(screen.getByRole('button', { name: '+' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add to My List');
  });
});

describe('Toasts', () => {
  it('shows and dismisses notifications', async () => {
    function Notify() {
      const { success } = useToast();
      return <Button onClick={() => success('Profile saved', 'Robin is up to date.')}>Save</Button>;
    }
    renderUi(<Notify />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const status = await screen.findByText('Profile saved');
    expect(screen.getByText('Robin is up to date.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    await waitFor(() => expect(status).not.toBeInTheDocument());
  });

  it('replaces a toast with the same id and caps the stack', () => {
    vi.useFakeTimers();
    try {
      const store = new ToastStore();
      store.show({ id: 'x', title: 'one' });
      store.show({ id: 'x', title: 'two' });
      expect(store.getSnapshot()).toHaveLength(1);
      for (let i = 0; i < 6; i++) store.show({ title: `t${i}` });
      expect(store.getSnapshot()).toHaveLength(4);
      store.dismiss();
      act(() => void vi.runAllTimers());
      expect(store.getSnapshot()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a toast shown again while its previous copy fades out, and ignores unknown ids', () => {
    vi.useFakeTimers();
    try {
      const store = new ToastStore();
      const listener = vi.fn();
      store.subscribe(listener);
      store.dismiss('nothing-here');
      expect(listener).not.toHaveBeenCalled();
      store.show({ id: 'expired', title: 'Your session expired' });
      store.dismiss('expired');
      store.show({ id: 'expired', title: 'Your session expired' });
      act(() => void vi.runAllTimers());
      expect(store.getSnapshot()).toEqual([expect.objectContaining({ id: 'expired', open: true })]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('DataTable', () => {
  interface Row {
    id: string;
    name: string;
    plays: number;
  }
  const rows: Row[] = [
    { id: '1', name: 'Lanternfall', plays: 12 },
    { id: '2', name: 'Copperline', plays: 40 },
    { id: '3', name: 'Meridian Drift', plays: 3 },
  ];
  const columns: DataTableColumn<Row>[] = [
    { id: 'name', header: 'Title', sortable: true, sortValue: (r) => r.name, rowHeader: true },
    { id: 'plays', header: 'Plays', sortable: true, sortValue: (r) => r.plays, align: 'right' },
  ];
  const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent);

  it('sorts client-side and reports aria-sort', async () => {
    renderUi(<DataTable caption="Top titles" columns={columns} data={rows} rowKey={(r) => r.id} />);
    expect(screen.getByRole('table', { name: 'Top titles' })).toBeInTheDocument();
    expect(names()).toEqual(['Lanternfall', 'Copperline', 'Meridian Drift']);
    await userEvent.click(screen.getByRole('button', { name: /plays/i }));
    expect(screen.getByRole('columnheader', { name: /plays/i })).toHaveAttribute('aria-sort', 'ascending');
    expect(names()).toEqual(['Meridian Drift', 'Lanternfall', 'Copperline']);
    await userEvent.click(screen.getByRole('button', { name: /plays/i }));
    expect(screen.getByRole('columnheader', { name: /plays/i })).toHaveAttribute('aria-sort', 'descending');
    expect(names()).toEqual(['Copperline', 'Lanternfall', 'Meridian Drift']);
  });

  it('leaves sorting to the server when controlled', async () => {
    const onSortChange = vi.fn();
    renderUi(
      <DataTable
        caption="Users"
        columns={[{ id: 'name', header: 'Name', sortable: true, rowHeader: true }]}
        data={rows}
        rowKey={(r) => r.id}
        sort={null}
        onSortChange={onSortChange}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /name/i }));
    expect(onSortChange).toHaveBeenCalledWith({ columnId: 'name', direction: 'asc' });
    expect(names()).toEqual(['Lanternfall', 'Copperline', 'Meridian Drift']);
  });

  it('renders loading and empty states', () => {
    const { rerender } = renderUi(
      <DataTable caption="Jobs" columns={columns} data={[]} rowKey={(r) => r.id} loading />,
    );
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
    rerender(
      <DataTable caption="Jobs" columns={columns} data={[]} rowKey={(r) => r.id} empty="No jobs yet." />,
    );
    expect(screen.getByText('No jobs yet.')).toBeInTheDocument();
  });
});

describe('Pagination and LoadMore', () => {
  it('pages forward and backward', async () => {
    const onPageChange = vi.fn();
    renderUi(<Pagination page={1} pageCount={3} onPageChange={onPageChange} />);
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('loads automatically once the button appears and again after each page while it stays in view', () => {
    const observers: Array<{ callback: IntersectionObserverCallback; disconnected: boolean }> = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly entry: { callback: IntersectionObserverCallback; disconnected: boolean };
        constructor(callback: IntersectionObserverCallback) {
          this.entry = { callback, disconnected: false };
          observers.push(this.entry);
        }
        observe() {}
        disconnect() {
          this.entry.disconnected = true;
        }
      },
    );
    const inView = () => {
      const live = observers.filter((o) => !o.disconnected);
      for (const o of live) {
        o.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as unknown as IntersectionObserver,
        );
      }
      return live.length;
    };
    try {
      const onLoadMore = vi.fn();
      // An infinite query starts without a next page: the button (and its observer) only appear later.
      const { rerender } = renderUi(
        <LoadMore auto hasMore={false} loading={false} onLoadMore={onLoadMore} />,
      );
      expect(inView()).toBe(0);
      rerender(<LoadMore auto hasMore loading={false} onLoadMore={onLoadMore} />);
      expect(inView()).toBe(1);
      expect(onLoadMore).toHaveBeenCalledTimes(1);
      rerender(<LoadMore auto hasMore loading onLoadMore={onLoadMore} />);
      expect(inView()).toBe(0); // no observer while a page loads
      rerender(<LoadMore auto hasMore loading={false} onLoadMore={onLoadMore} />);
      expect(inView()).toBe(1); // a fresh observer: still in view → next page
      expect(onLoadMore).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('loads more until the list ends', async () => {
    const onLoadMore = vi.fn();
    const { rerender } = renderUi(<LoadMore hasMore loading={false} onLoadMore={onLoadMore} />);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onLoadMore).toHaveBeenCalledOnce();
    rerender(<LoadMore hasMore={false} loading={false} onLoadMore={onLoadMore} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('feedback components', () => {
  it('announces loading with a label', () => {
    renderUi(<Spinner label="Loading profiles" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading profiles');
  });

  it('keeps skeletons away from assistive tech', () => {
    const { container } = renderUi(<Skeleton className="h-4" />);
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('offers a retry with a friendly error message', async () => {
    const onRetry = vi.fn();
    renderUi(<ErrorState error={new TypeError('Failed to fetch')} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot reach the server/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('renders empty states, badges and key hints', () => {
    renderUi(
      <>
        <EmptyState
          title="Your list is empty"
          description="Add titles with +."
          action={<Button>Browse</Button>}
        />
        <Badge variant="highlight">New</Badge>
        <Kbd>Esc</Kbd>
      </>,
    );
    expect(screen.getByRole('heading', { name: 'Your list is empty' })).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getByText('Esc').tagName).toBe('KBD');
  });
});

describe('Avatar', () => {
  it('shows initials until the image loads (jsdom never loads images)', async () => {
    renderApp(<Avatar src="/api/v1/profiles/avatars/cloud-03.svg" name="Robin Ash" />);
    expect(await screen.findByText('RA', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getByText('Robin Ash')).toHaveClass('sr-only');
  });

  it('draws the initials on the AA-safe brand fill', async () => {
    renderApp(<Avatar name="Robin Ash" />);
    const fallback = (await screen.findByText('RA')).parentElement;
    expect(fallback).toHaveClass('bg-brand-fill-gradient', 'text-on-primary');
    expect(fallback).not.toHaveClass('bg-brand-gradient');
  });
});

describe('labels on the brand gradient', () => {
  it('puts brand badges on the deeper fill gradient', () => {
    renderUi(<Badge variant="brand">Premium</Badge>);
    expect(screen.getByText('Premium')).toHaveClass('bg-brand-fill-gradient', 'text-on-primary');
    expect(screen.getByText('Premium')).not.toHaveClass('bg-brand-gradient');
  });

  it('never sets text on the signature gradient (white on it is only 3.2:1)', () => {
    // Every class string in the app's sources: `bg-brand-gradient` may only paint marks, rings and art, never sit
    // behind a label (`bg-brand-fill-gradient` is the ≥ 4.8:1 variant for those).
    const root = path.resolve(__dirname, '../..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          for (const [literal] of readFileSync(file, 'utf8').matchAll(/(['"`])(?:(?!\1).)*\bbg-brand-gradient\b(?:(?!\1).)*\1/g)) {
            if (/\btext-(?!brand-gradient)/.test(literal)) offenders.push(`${path.relative(root, file)}: ${literal}`);
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
