import { describe, expect, test } from 'vitest';
import { buildCsp, CSP_DIRECTIVES } from '../csp';

describe('內容安全政策（CSP）', () => {
  const csp = buildCsp();

  test('不允許內嵌程式與 eval，也不允許 <object>/<embed>', () => {
    expect(CSP_DIRECTIVES['script-src']).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  test('只會連到網站實際需要的服務', () => {
    expect(CSP_DIRECTIVES['connect-src']).toEqual([
      "'self'",
      'https://raw.githubusercontent.com',
      'https://invoice.etax.nat.gov.tw',
      'https://gmail.googleapis.com',
      'https://accounts.google.com/gsi/',
      'https://oauth2.googleapis.com',
      'https://generativelanguage.googleapis.com',
    ]);
    expect(CSP_DIRECTIVES['script-src']).toEqual(["'self'", 'https://accounts.google.com/gsi/client']);
  });

  test('格式為「指令 值; 指令 值」', () => {
    expect(csp.startsWith("default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; ")).toBe(true);
  });
});
