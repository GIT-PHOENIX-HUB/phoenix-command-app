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
    expect(gatewayOrigin(' https://gw.phoenix-sample.com/api/ ')).toBe('https://gw.phoenix-sample.com');
    for (const bad of ['http://gw.phoenix-sample.com', 'https://user:pw@gw.phoenix-sample.com', 'https://gw.phoenix-sample.com/?k=1', 'gw.phoenix-sample.com']) {
      expect(() => gatewayOrigin(bad), bad).toThrow();
    }
  });

  it('refuses a local or private gateway address', () => {
    for (const bad of ['https://localhost', 'https://gateway', 'https://box.internal', 'https://127.0.0.1', 'https://10.1.2.3', 'https://192.168.1.5', 'https://172.20.0.1', 'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://[::ffff:10.0.0.1]', 'https://gw.example']) {
      expect(() => gatewayOrigin(bad), bad).toThrow(/public/);
    }
  });

  it('adds the gateway to connect-src once, and nowhere else', () => {
    const once = allowGateway(config, 'https://gw.phoenix-sample.com');
    expect(once.globalHeaders['Content-Security-Policy']).toBe("default-src 'self'; connect-src 'self' https://login.microsoftonline.com https://gw.phoenix-sample.com; img-src 'self'");
    expect(allowGateway(once, 'https://gw.phoenix-sample.com')).toEqual(once);
  });
});
