import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useApi } from '../client/context';
import { invalidateAfterWatching } from '../query/playback';
import { useSession } from '../session/hooks';
import type { PlayerAdapter, VisibilitySource } from './adapter';
import {
  PlaybackController,
  type EndedSession,
  type PlaybackControllerOptions,
  type PlaybackSnapshot,
} from './controller';

export interface UsePlaybackOptions extends Omit<PlaybackControllerOptions, 'api'> {
  /** The platform player; null until it is mounted (the session is loaded into it once attached). */
  adapter: PlayerAdapter | null;
  /** Heartbeat when hidden / backgrounded: `documentVisibility` (web) or an AppState source (React Native). */
  visibility?: VisibilitySource;
}

export interface UsePlaybackResult {
  state: PlaybackSnapshot;
  controller: PlaybackController;
}

/**
 * React binding of `PlaybackController`. Autoplay follows the active profile's `autoplayNextEpisode` unless
 * given; ended sessions refresh Continue Watching, the title's progress and history; unmounting stops the
 * session with its final position.
 *
 *   const { state, controller } = usePlayback({ adapter, capabilities, visibility: documentVisibility });
 *   useEffect(() => { void controller.start({ titleId, episodeId }); }, [controller, titleId, episodeId]);
 */
export function usePlayback({ adapter, visibility, ...options }: UsePlaybackOptions): UsePlaybackResult {
  const api = useApi();
  const queryClient = useQueryClient();
  const { profile } = useSession();
  const profileId = useRef(profile?.id ?? '');
  profileId.current = profile?.id ?? '';

  const resolved: Omit<PlaybackControllerOptions, 'api'> = {
    ...options,
    autoplayNextEpisode: options.autoplayNextEpisode ?? profile?.autoplayNextEpisode ?? true,
    onSessionEnd: (ended: EndedSession) => {
      if (profileId.current) void invalidateAfterWatching(queryClient, profileId.current, [ended.titleId]);
      options.onSessionEnd?.(ended);
    },
  };
  const [controller] = useState(() => new PlaybackController({ api, ...resolved }));

  useEffect(() => {
    controller.setOptions(resolved);
  });

  useEffect(() => {
    if (!adapter) return;
    controller.attach(adapter);
    return () => controller.detach();
  }, [controller, adapter]);

  useEffect(() => (visibility ? controller.bindVisibility(visibility) : undefined), [controller, visibility]);

  useEffect(
    () => () => {
      void controller.stop();
    },
    [controller],
  );

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return { state, controller };
}
