import { describe, expect, it } from 'vitest';
import { allowGateway, gatewayOrigin } from '../../vite.config';

const config = { globalHeaders: { 'Content-Security-Policy': "default-src 'self'; connect-src 'self' https://login.microsoftonline.com; img-src 'self'" } };

describe('build settings', () => {
  it('an empty gateway address means "same address as the app"', () => {
    expect(gatewayOrigin('')).toBeNull();
    expect(gatewayOrigin(undefined)).toBeNull();
    expect(allowGateway(config, null)).toBe(config);
  });

  it('accepts only a plain https address', () => {
    expect(gatewayOrigin(' https://gw.example/api/ ')).toBe('https://gw.example');
    for (const bad of ['http://gw.example', 'https://user:pw@gw.example', 'https://gw.example/?k=1', 'gw.example']) {
      expect(() => gatewayOrigin(bad), bad).toThrow();
    }
  });

  it('adds the gateway to connect-src once, and nowhere else', () => {
    const once = allowGateway(config, 'https://gw.example');
    expect(once.globalHeaders['Content-Security-Policy']).toBe("default-src 'self'; connect-src 'self' https://login.microsoftonline.com https://gw.example; img-src 'self'");
    expect(allowGateway(once, 'https://gw.example')).toEqual(once);
  });
});
