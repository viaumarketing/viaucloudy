import { Globe, LockOpen, PlugZap } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { brand } from '../../lib/brand';
import { checkServerAddress, displayHost, isInsecureServerUrl, ServerAddressProblem } from '../../lib/serverAddress';
import { useServer } from '../../lib/server';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Logo } from '../../ui/Logo';
import { Text } from '../../ui/Text';
import { colors, safe, u } from '../../ui/theme';
import { OnScreenKeyboard } from '../keyboard/OnScreenKeyboard';
import { TextDisplay } from '../keyboard/TextDisplay';

type Status =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'error'; message: string }
  /** An explicit http:// address on a public name: connected only when the viewer confirms (Connect again). */
  | { kind: 'insecure'; value: string; url: string };

/**
 * First launch of a build without a server baked in: the viewer types the address of their media server with
 * the remote (https first, then http for a NAS on the home network); the app checks that a ViauCloudy
 * server answers there before remembering it.
 */
export function ServerAddressScreen() {
  const server = useServer();
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const connect = async () => {
    if (status.kind === 'checking') return;
    if (status.kind === 'insecure' && status.value === value) {
      await server.choose(status.url);
      return;
    }
    setStatus({ kind: 'checking' });
    try {
      const checked = await checkServerAddress(value, (input, init) => fetch(input, init));
      if (isInsecureServerUrl(checked.url)) setStatus({ kind: 'insecure', value, url: checked.url });
      else await server.choose(checked.url);
    } catch (error) {
      const message =
        error instanceof ServerAddressProblem
          ? messageFor(error)
          : 'Something went wrong while connecting. Try again.';
      setStatus({ kind: 'error', message });
    }
  };

  const onChange = (next: string) => {
    setValue(next);
    if (status.kind === 'error' || status.kind === 'insecure') setStatus({ kind: 'idle' });
  };

  return (
    <View style={styles.screen} testID="server-screen">
      <View style={styles.intro}>
        <Logo width={360} />
        <Text variant="display" style={{ marginTop: u(72) }}>
          Connect to your server
        </Text>
        <Text variant="bodyLarge" tone="muted" style={{ marginTop: u(20), maxWidth: u(820) }}>
          {`Enter the address of the ${brand.name} server you watch on — the website where you manage your membership.`}
        </Text>
        <View style={{ marginTop: u(48) }}>
          <TextDisplay
            label="Server address"
            value={value}
            placeholder="watch.example.com"
            icon={Globe}
            active
            error={status.kind === 'error' || status.kind === 'insecure'}
            testID="server-address"
          />
          <View style={styles.message} accessibilityLiveRegion="polite">
            {status.kind === 'error' ? (
              <Text variant="body" tone="danger">
                {status.message}
              </Text>
            ) : status.kind === 'insecure' ? (
              <View testID="insecure-warning">
                <View style={styles.warningTitle}>
                  <Icon icon={LockOpen} size={28} color={colors.danger} />
                  <Text variant="bodyLarge" tone="danger" weight="bold">
                    Not secure: your password would be sent unencrypted
                  </Text>
                </View>
                <Text variant="body" tone="muted" style={{ marginTop: u(8), maxWidth: u(820) }}>
                  {`${displayHost(status.url)} does not use https: anyone on the network between this TV and the server could read your password and take over your account. Use an https:// address if the server has one, or choose Connect again to continue.`}
                </Text>
              </View>
            ) : (
              <Text variant="body" tone="subtle">
                For a server at home you can also use its network address, like 192.168.1.20:8080.
              </Text>
            )}
          </View>
          <Button
            label={status.kind === 'checking' ? 'Connecting…' : status.kind === 'insecure' ? 'Connect anyway' : 'Connect'}
            icon={PlugZap}
            variant="primary"
            size="lg"
            busy={status.kind === 'checking'}
            disabled={!value.trim()}
            onPress={() => void connect()}
            style={{ alignSelf: 'flex-start', marginTop: u(32) }}
            testID="server-connect"
          />
        </View>
      </View>
      <View style={styles.keyboard}>
        <OnScreenKeyboard mode="url" value={value} onChange={onChange} onSubmit={() => void connect()} submitLabel="Connect" autoFocus />
      </View>
    </View>
  );
}

function messageFor(problem: ServerAddressProblem): string {
  switch (problem.reason) {
    case 'invalid':
      return problem.message;
    case 'unsupported_scheme':
      return 'Use an address that starts with https:// or http://.';
    case 'unreachable':
      return 'Nothing answered at that address. Check the spelling and that the server is running.';
    case 'not_viaucloudy':
      return `That address answered, but it is not a ${brand.name} server.`;
  }
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: safe.x + u(24),
    paddingVertical: safe.y,
    gap: u(96),
    backgroundColor: colors.background,
  },
  intro: { flex: 1 },
  message: { marginTop: u(16), minHeight: u(40) },
  warningTitle: { flexDirection: 'row', alignItems: 'center', gap: u(12) },
  keyboard: {
    padding: u(32),
    borderRadius: u(24),
    backgroundColor: colors.backgroundAlt,
    borderWidth: u(2),
    borderColor: colors.border,
  },
});
