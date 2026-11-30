import { useDeviceCodeSignIn, useSystemInfo, type DeviceCodeState } from '@viaucloudy/app-core';
import { useRouter } from 'expo-router';
import { Mail, RefreshCw, Server } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { brand } from '../../lib/brand';
import { codeCharacters, displayUrl, formatCountdown } from '../../lib/format';
import { useServer } from '../../lib/server';
import { Button } from '../../ui/Button';
import { Logo } from '../../ui/Logo';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { QRCode } from '../../ui/QRCode';
import { Skeleton } from '../../ui/Skeleton';
import { Spinner } from '../../ui/States';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';

/** A code that expires while nobody looks is replaced this many times before the screen asks. */
const AUTO_REFRESHES = 3;

/**
 * TV sign-in with a code (device authorization): the viewer opens the activation page on a phone or computer
 * (typed, or by scanning the QR code), signs in there and enters the code; this screen polls until the code is
 * approved (honouring `slow_down`), then the session signs in. Expired codes are replaced automatically a few
 * times; after that, or when the request was declined, the viewer asks for a new one.
 */
export function DeviceCodeScreen() {
  const router = useRouter();
  const server = useServer();
  const info = useSystemInfo();
  const { state, start } = useDeviceCodeSignIn();
  const refreshes = useRef(0);

  useEffect(() => {
    if (state.status === 'pending') return;
    if (state.status === 'expired' && refreshes.current < AUTO_REFRESHES) {
      refreshes.current += 1;
      void start();
    }
  }, [state.status, start]);

  const newCode = () => {
    refreshes.current = 0;
    void start();
  };

  const pending = state.status === 'pending' ? state : null;
  const activationUrl = info.data?.activationUrl ?? pending?.code.verificationUrl ?? null;
  const qrValue = pending?.code.verificationUrlComplete ?? null;
  const stuck = state.status === 'expired' || state.status === 'denied' || state.status === 'error';
  const fixedServer = server.state.status === 'ready' && server.state.fixed;

  return (
    <View style={styles.screen} testID="device-code-screen">
      <Logo width={300} />
      <View style={styles.body}>
        <View style={styles.steps}>
          <Text variant="display">{`Sign in to ${info.data?.name ?? brand.name}`}</Text>
          <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(12) }}>
            Use your phone or computer — no typing on the TV.
          </Text>
          <NotSecureBadge style={{ marginTop: u(16) }} />

          <Step number={1} label="On your phone or computer, go to">
            {activationUrl ? (
              <Text variant="heading" tone="primary" weight="displayHeavy" selectable testID="activation-url">
                {displayUrl(activationUrl)}
              </Text>
            ) : (
              <Skeleton style={{ width: u(560), height: u(52), borderRadius: u(10) }} />
            )}
          </Step>

          <Step number={2} label="Sign in and enter this code">
            <CodeDisplay state={state} />
          </Step>

          <View style={styles.status} accessibilityLiveRegion="polite">
            <StatusLine state={state} />
          </View>
        </View>

        <View style={styles.qrPanel}>
          {qrValue ? (
            <QRCode value={qrValue} size={340} />
          ) : (
            <Skeleton style={{ width: u(340), height: u(340), borderRadius: u(16) }} />
          )}
          <Text variant="body" tone="muted" align="center" style={{ marginTop: u(24), maxWidth: u(380) }}>
            Or scan with your phone’s camera to open the page with the code filled in.
          </Text>
        </View>
      </View>

      <View style={styles.actions}>
        {stuck ? (
          <Button label="Get a new code" icon={RefreshCw} variant="primary" size="lg" hasTVPreferredFocus onPress={newCode} testID="new-code" />
        ) : null}
        <Button
          label="Sign in with email"
          icon={Mail}
          size="lg"
          hasTVPreferredFocus={!stuck}
          onPress={() => router.push('/sign-in/email')}
          testID="email-sign-in"
        />
        {fixedServer ? null : (
          <Button label="Change server" icon={Server} variant="ghost" size="lg" onPress={() => void server.forget()} />
        )}
      </View>
    </View>
  );
}

function Step({ number, label, children }: { number: number; label: string; children: React.ReactNode }) {
  return (
    <View style={styles.step}>
      <View style={styles.stepNumber}>
        <Text variant="title" weight="bold">
          {number}
        </Text>
      </View>
      <View style={{ flex: 1, gap: u(10) }}>
        <Text variant="bodyLarge" tone="muted">
          {label}
        </Text>
        {children}
      </View>
    </View>
  );
}

function CodeDisplay({ state }: { state: DeviceCodeState }) {
  if (state.status !== 'pending') {
    return <Skeleton style={{ width: u(640), height: u(104), borderRadius: u(14) }} />;
  }
  const code = state.code.userCode;
  return (
    <View style={styles.code} accessible accessibilityLabel={`Code ${code.split('').join(' ')}`} testID="user-code">
      {codeCharacters(code).map((char, index) =>
        char === '-' ? (
          <View key={`sep-${index}`} style={styles.codeSeparator} />
        ) : (
          <View key={`${char}-${index}`} style={styles.codeChar}>
            <Text variant="display" weight="displayHeavy" style={{ fontSize: u(64), lineHeight: u(76) }}>
              {char}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}

function StatusLine({ state }: { state: DeviceCodeState }) {
  const remaining = useRemaining(state.status === 'pending' ? state.expiresAt : null);
  switch (state.status) {
    case 'idle':
    case 'requesting':
      return <Text variant="body" tone="muted">Getting a code…</Text>;
    case 'pending':
      return (
        <View style={styles.row}>
          <Spinner size="small" />
          <Text variant="body" tone="muted">
            {`Waiting for you to enter the code · expires in ${formatCountdown(remaining)}`}
          </Text>
        </View>
      );
    case 'approved':
      return (
        <View style={styles.row}>
          <Spinner size="small" />
          <Text variant="body" tone="success">Approved — signing you in…</Text>
        </View>
      );
    case 'expired':
      return <Text variant="body" tone="warning">This code expired. Get a new code to try again.</Text>;
    case 'denied':
      return <Text variant="body" tone="danger">The sign-in was declined on the activation page.</Text>;
    case 'error':
      return <Text variant="body" tone="danger">Couldn’t get a code from the server. Check the connection and try again.</Text>;
  }
}

function useRemaining(expiresAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return expiresAt == null ? 0 : expiresAt - now;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: safe.x + u(24),
    paddingTop: safe.y + u(16),
    paddingBottom: safe.y,
    backgroundColor: colors.background,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(96),
  },
  steps: { flex: 1, gap: u(8) },
  step: { flexDirection: 'row', gap: u(28), marginTop: u(44) },
  stepNumber: {
    width: u(56),
    height: u(56),
    borderRadius: u(28),
    backgroundColor: colors.primaryFill,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: u(2),
  },
  code: { flexDirection: 'row', alignItems: 'center', gap: u(10) },
  codeChar: {
    width: u(76),
    height: u(104),
    borderRadius: u(14),
    backgroundColor: colors.surfaceElevated,
    borderWidth: u(2),
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeSeparator: { width: u(28), height: u(6), borderRadius: u(3), backgroundColor: colors.textSubtle, marginHorizontal: u(6) },
  status: { marginTop: u(44), minHeight: u(44), marginLeft: u(84) },
  row: { flexDirection: 'row', alignItems: 'center', gap: u(16) },
  qrPanel: {
    alignItems: 'center',
    padding: u(40),
    borderRadius: u(28),
    backgroundColor: colors.backgroundAlt,
    borderWidth: u(2),
    borderColor: colors.border,
  },
  actions: { flexDirection: 'row', gap: u(24) },
});

