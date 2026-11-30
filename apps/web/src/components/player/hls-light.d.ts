/**
 * hls.js ships no declaration for its `./light` entry (the build without alternate audio, subtitles and DRM, which
 * the player does not need: the server muxes the selected audio track and subtitles are side-loaded WebVTT).
 * Same API as the full build.
 */
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
