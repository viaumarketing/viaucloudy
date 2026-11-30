import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, parseSettings, type AppSettings } from './playbackPrefs';
import { PREF_KEYS, prefs } from './storage';

interface SettingsContextValue {
  settings: AppSettings;
  update(patch: Partial<AppSettings>): void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/** Device-level app settings, persisted in AsyncStorage. */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    let alive = true;
    void prefs.get(PREF_KEYS.settings).then((stored) => {
      if (alive && stored) setSettings(parseSettings(stored));
    });
    return () => {
      alive = false;
    };
  }, []);

  const update = useCallback((patch: Partial<AppSettings>) => {
    setSettings((current) => {
      const next = parseSettings({ ...current, ...patch });
      void prefs.set(PREF_KEYS.settings, next);
      return next;
    });
  }, []);

  const value = useMemo(() => ({ settings, update }), [settings, update]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useAppSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useAppSettings() must be used inside <SettingsProvider>');
  return value;
}
