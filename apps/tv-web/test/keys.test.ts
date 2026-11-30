import { describe, expect, it, vi } from 'vitest';
import { isMediaKey, isNavigationKey, KEY_CODES, remoteKeyOf, TIZEN_MEDIA_KEYS } from '../src/platform/keys';
import {
  detectRuntime,
  deviceName,
  exitApp,
  isUhdPanel,
  platformVersion,
  registerTizenKeys,
} from '../src/platform/runtime';

const TIZEN_UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36';
const WEBOS_UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';
const CHROME_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

describe('remote keys', () => {
  it('maps the Tizen and webOS remote codes (their `key` is often "Unidentified")', () => {
    expect(remoteKeyOf({ keyCode: 10009, key: 'XF86Back' })).toBe('back'); // Tizen Return
    expect(remoteKeyOf({ keyCode: 461, key: 'Unidentified' })).toBe('back'); // webOS Back
    expect(remoteKeyOf({ keyCode: 415 })).toBe('play');
    expect(remoteKeyOf({ keyCode: 19, key: 'Unidentified' })).toBe('pause');
    expect(remoteKeyOf({ keyCode: 10252 })).toBe('playPause');
    expect(remoteKeyOf({ keyCode: 413 })).toBe('stop');
    expect(remoteKeyOf({ keyCode: 417 })).toBe('fastForward');
    expect(remoteKeyOf({ keyCode: 412 })).toBe('rewind');
    expect(remoteKeyOf({ which: 13 })).toBe('enter');
  });

  it('maps the browser preview keys: arrows, Enter, Escape / Backspace (Back), Space and media keys', () => {
    expect(remoteKeyOf({ key: 'ArrowLeft', keyCode: 37 })).toBe('left');
    expect(remoteKeyOf({ key: 'ArrowUp' })).toBe('up');
    expect(remoteKeyOf({ key: 'ArrowRight' })).toBe('right');
    expect(remoteKeyOf({ key: 'ArrowDown' })).toBe('down');
    expect(remoteKeyOf({ key: 'Enter', keyCode: 13 })).toBe('enter');
    expect(remoteKeyOf({ key: 'Escape', keyCode: 27 })).toBe('back');
    expect(remoteKeyOf({ key: 'Backspace', keyCode: 8 })).toBe('back');
    expect(remoteKeyOf({ key: ' ', keyCode: 32 })).toBe('playPause');
    expect(remoteKeyOf({ key: 'MediaPlayPause' })).toBe('playPause');
    expect(remoteKeyOf({ key: 'MediaFastForward' })).toBe('fastForward');
  });

  it('ignores everything else', () => {
    expect(remoteKeyOf({ key: 'a', keyCode: 65 })).toBeNull();
    expect(remoteKeyOf({ key: '5', keyCode: 53 })).toBeNull();
    expect(remoteKeyOf({})).toBeNull();
  });

  it('tells navigation keys (spatial navigation) from media keys', () => {
    expect(isNavigationKey('up')).toBe(true);
    expect(isNavigationKey('enter')).toBe(true);
    expect(isNavigationKey('back')).toBe(false);
    expect(isMediaKey('playPause')).toBe(true);
    expect(isMediaKey('back')).toBe(false);
    expect(KEY_CODES.tizenBack).toBe(10009);
    expect(KEY_CODES.webosBack).toBe(461);
  });
});

describe('TV runtime', () => {
  it('detects Tizen, webOS and plain browsers', () => {
    expect(detectRuntime({ userAgent: TIZEN_UA })).toBe('tizen');
    expect(detectRuntime({ userAgent: CHROME_UA, tizen: {} })).toBe('tizen');
    expect(detectRuntime({ userAgent: WEBOS_UA })).toBe('webos');
    expect(detectRuntime({ userAgent: CHROME_UA, PalmSystem: {} })).toBe('webos');
    expect(detectRuntime({ userAgent: CHROME_UA })).toBe('browser');
  });

  it('registers the media and number keys with tizen.tvinputdevice, skipping the ones a model lacks', () => {
    const registerKey = vi.fn((name: string) => {
      if (name === 'MediaPlayPause') throw new Error('not supported');
    });
    const registered = registerTizenKeys({ userAgent: TIZEN_UA, tizen: { tvinputdevice: { registerKey } } });
    expect(registerKey).toHaveBeenCalledTimes(TIZEN_MEDIA_KEYS.length);
    expect(registered).toContain('MediaPlay');
    expect(registered).toContain('0');
    expect(registered).not.toContain('MediaPlayPause');
    expect(registerTizenKeys({ userAgent: CHROME_UA })).toEqual([]);
  });

  it('names the device for "Manage devices"', () => {
    expect(
      deviceName('tizen', { userAgent: TIZEN_UA, webapis: { productinfo: { getRealModel: () => 'QN65Q80B' } } }),
    ).toBe('Samsung TV QN65Q80B');
    expect(deviceName('tizen', { userAgent: TIZEN_UA })).toBe('Samsung TV');
    expect(
      deviceName('webos', { userAgent: WEBOS_UA, PalmSystem: { deviceInfo: JSON.stringify({ modelName: 'OLED55C2' }) } }),
    ).toBe('LG TV OLED55C2');
    expect(deviceName('webos', { userAgent: WEBOS_UA, PalmSystem: { deviceInfo: '{broken' } })).toBe('LG TV');
    expect(deviceName('browser', { userAgent: CHROME_UA })).toBe('TV app in Chrome');
  });

  it('reads the platform version and whether the panel is 4K', () => {
    expect(platformVersion('tizen', { userAgent: TIZEN_UA })).toBe('Tizen 6.5');
    expect(platformVersion('webos', { userAgent: WEBOS_UA, PalmSystem: { deviceInfo: '{"platformVersion":"6.3.1"}' } })).toBe('webOS 6.3.1');
    expect(platformVersion('browser', { userAgent: CHROME_UA })).toBeNull();
    expect(isUhdPanel('tizen', { userAgent: TIZEN_UA, webapis: { productinfo: { isUdPanelSupported: () => false } } })).toBe(false);
    expect(isUhdPanel('tizen', { userAgent: TIZEN_UA })).toBeNull();
    expect(isUhdPanel('webos', { userAgent: WEBOS_UA, PalmSystem: { deviceInfo: '{"uhd":true}' } })).toBe(true);
    expect(isUhdPanel('webos', { userAgent: WEBOS_UA, PalmSystem: { deviceInfo: '{"screenWidth":1920}' } })).toBe(false);
  });

  it('leaves the app the platform way', () => {
    const exit = vi.fn();
    expect(exitApp('tizen', { userAgent: TIZEN_UA, tizen: { application: { getCurrentApplication: () => ({ exit }) } } })).toBe(true);
    expect(exit).toHaveBeenCalled();
    const platformBack = vi.fn();
    expect(exitApp('webos', { userAgent: WEBOS_UA, PalmSystem: { platformBack } })).toBe(true);
    expect(platformBack).toHaveBeenCalled();
    expect(exitApp('browser', { userAgent: CHROME_UA })).toBe(false);
  });
});
