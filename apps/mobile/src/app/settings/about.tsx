import { useLegalInfo, useSystemInfo } from '@viaucloudy/app-core';
import type { LegalDocument } from '@viaucloudy/contracts';
import * as WebBrowser from 'expo-web-browser';
import { FileText, LifeBuoy, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { brand } from '../../lib/brand';
import { appVersion } from '../../lib/identity';
import { useAppLayout } from '../../lib/layout';
import { parseMarkdownBlocks } from '../../lib/markdown';
import { routes, safeHttpUrl } from '../../lib/routes';
import { ListRow, ListSection } from '../../ui/ListRow';
import { Logo } from '../../ui/Logo';
import { ScreenHeader } from '../../ui/ScreenHeader';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';
import { colors, radii } from '../../ui/theme';

/** Opens an http(s) page in the in-app browser (anything else from the server is ignored). */
const open = (url: string | null | undefined) => {
  const safe = safeHttpUrl(url);
  if (!safe) return;
  void WebBrowser.openBrowserAsync(safe, {
    controlsColor: colors.primary,
    toolbarColor: colors.background,
  }).catch(() => undefined);
};

/** Operator-written Markdown as plain text blocks (headings, paragraphs, lists; no HTML, no links). */
function MarkdownText({ markdown }: { markdown: string }) {
  const blocks = parseMarkdownBlocks(markdown);
  return (
    <View style={{ gap: 12 }}>
      {blocks.map((block, i) =>
        block.type === 'heading' ? (
          <Text key={i} variant="heading" accessibilityRole="header">
            {block.text}
          </Text>
        ) : block.type === 'list' ? (
          <View key={i} style={{ gap: 4 }}>
            {block.items.map((item, j) => (
              <View key={j} style={styles.listItem}>
                <Text tone="muted" style={styles.bullet}>
                  {block.ordered ? `${j + 1}.` : '•'}
                </Text>
                <Text tone="muted" style={{ flex: 1 }}>
                  {item}
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <Text key={i} tone="muted">
            {block.text}
          </Text>
        ),
      )}
    </View>
  );
}

/** The software behind every white-label build. */
const SOFTWARE_NAME = 'ViauCloudy';

/** About: versions, the operator's legal documents and the metadata providers' required attribution. */
export default function AboutScreen() {
  const insets = useSafeAreaInsets();
  const layout = useAppLayout();
  const info = useSystemInfo();
  const legal = useLegalInfo();
  const [reading, setReading] = useState<{ title: string; markdown: string } | null>(null);

  const legalRow = (title: string, doc: LegalDocument | undefined, icon: typeof FileText) => {
    const markdown = doc?.markdown?.trim() ? doc.markdown : null;
    const url = safeHttpUrl(doc?.url);
    if (!markdown && !url) return null;
    return (
      <ListRow
        icon={icon}
        title={title}
        accessibilityHint={markdown ? undefined : 'Opens the page in the browser'}
        onPress={() => (markdown ? setReading({ title, markdown }) : open(url))}
      />
    );
  };
  const supportUrl = safeHttpUrl(brand.supportUrl);
  const terms = legalRow('Terms of Use', legal.data?.terms, FileText);
  const privacy = legalRow('Privacy Policy', legal.data?.privacy, ShieldCheck);
  const operator = legal.data?.operatorName ?? info.data?.name ?? null;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="About" fallback={routes.settings} />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingHorizontal: layout.gutter, paddingBottom: insets.bottom + 32 },
        ]}
      >
        <View style={[styles.column, { maxWidth: 720 }]}>
          <View style={styles.hero}>
            <Logo height={34} />
            <Text tone="muted" align="center">
              Version {appVersion}
              {info.data ? ` · Server ${info.data.name} ${info.data.version}` : ''}
            </Text>
            {operator ? (
              <Text variant="caption" tone="subtle" align="center">
                This service is run by {operator}.
                {legal.data?.contactEmail ? ` Contact: ${legal.data.contactEmail}` : ''}
              </Text>
            ) : null}
          </View>

          {terms || privacy || supportUrl ? (
            <ListSection title="Legal & help">
              {terms}
              {privacy}
              {supportUrl ? (
                <ListRow
                  icon={LifeBuoy}
                  title="Help"
                  accessibilityHint="Opens the page in the browser"
                  onPress={() => open(supportUrl)}
                />
              ) : null}
            </ListSection>
          ) : null}

          <ListSection title="Movie and TV information">
            <View style={styles.attribution}>
              <View style={styles.providerTag}>
                <Text variant="label">TMDB</Text>
              </View>
              <Text variant="caption" tone="muted" style={{ flex: 1 }}>
                This product uses the TMDB API but is not endorsed or certified by TMDB.
              </Text>
            </View>
            <View style={styles.attribution}>
              <View style={styles.providerTag}>
                <Text variant="label">TheTVDB</Text>
              </View>
              <Text variant="caption" tone="muted" style={{ flex: 1 }}>
                Metadata provided by TheTVDB. Please consider adding missing information or subscribing at
                thetvdb.com.
              </Text>
            </View>
          </ListSection>

          <Text variant="caption" tone="subtle" align="center">
            {brand.name === SOFTWARE_NAME
              ? `${SOFTWARE_NAME} is self-hosted streaming software.`
              : `${brand.name} is powered by ${SOFTWARE_NAME}, self-hosted streaming software.`}{' '}
            Content is provided by the operator of this service, who is responsible for holding the rights to
            it.
          </Text>
        </View>
      </ScrollView>

      <Sheet visible={!!reading} title={reading?.title ?? ''} onClose={() => setReading(null)} maxWidth={720}>
        {reading ? <MarkdownText markdown={reading.markdown} /> : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: 24, alignItems: 'center' },
  column: { width: '100%', gap: 24 },
  hero: { alignItems: 'center', gap: 10 },
  attribution: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  listItem: { flexDirection: 'row', gap: 8 },
  bullet: { minWidth: 14 },
  providerTag: {
    width: 84,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceElevated,
  },
});
