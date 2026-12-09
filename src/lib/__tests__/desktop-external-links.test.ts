import { describe, expect, it } from 'vitest';
import { classifyDesktopLink } from '../desktop-external-links';

describe('desktop link classification', () => {
  const origin = 'http://tauri.localhost';

  it('keeps bundled links and local blob exports inside the app', () => {
    expect(classifyDesktopLink('/#/settings', origin)).toBe('local');
    expect(classifyDesktopLink('blob:http://tauri.localhost/example', origin)).toBe('local');
  });

  it('opens only ordinary external web links in the browser', () => {
    expect(classifyDesktopLink('https://example.test/docs', origin)).toBe('external');
    expect(classifyDesktopLink('http://tauri.localhost.example/', origin)).toBe('external');
    expect(classifyDesktopLink('https://user:password@example.test/', origin)).toBe('blocked');
    expect(classifyDesktopLink('http://user@tauri.localhost/', origin)).toBe('blocked');
  });

  it('blocks external non-web protocols', () => {
    expect(classifyDesktopLink('file:///C:/test', origin)).toBe('blocked');
    expect(classifyDesktopLink('javascript:alert(1)', origin)).toBe('blocked');
    expect(classifyDesktopLink('mailto:test@example.test', origin)).toBe('blocked');
    expect(classifyDesktopLink('https://[invalid', origin)).toBe('blocked');
  });
});
