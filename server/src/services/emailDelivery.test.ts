import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResendEmailDelivery } from './emailDelivery.js';

describe('ResendEmailDelivery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends registration OTPs through Resend without returning the code', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'email_123' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const delivery = new ResendEmailDelivery('re_test_key', 'Mesa <verify@example.com>');

    const result = await delivery.sendOtp({
      to: 'owner@example.com',
      code: '123456',
      purpose: 'REGISTER',
      restaurantName: '<img src=x onerror=alert(1)>'
    });

    expect(result).toEqual({});
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(new Headers(request.headers).get('authorization')).toBe('Bearer re_test_key');
    const body = JSON.parse(String(request.body)) as { from: string; to: string[]; subject: string; html: string; text: string };
    expect(body.from).toBe('Mesa <verify@example.com>');
    expect(body.to).toEqual(['owner@example.com']);
    expect(body.subject).toContain('verification code');
    expect(body.text).toContain('123456');
    expect(body.html).not.toContain('<img');
    expect(body.html).toContain('&lt;img');
  });

  it('returns a safe delivery error when Resend rejects the request', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private provider details', { status: 401 })));
    const delivery = new ResendEmailDelivery('re_invalid_key', 'Mesa <verify@example.com>');

    await expect(delivery.sendOtp({ to: 'owner@example.com', code: '123456', purpose: 'RESET_PASSWORD' }))
      .rejects.toMatchObject({ code: 'EMAIL_DELIVERY_FAILED', status: 502 });
    expect(errorLog).toHaveBeenCalledWith('[ResendEmailDelivery] Provider rejected email with HTTP status:', 401);
    expect(errorLog).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'private provider details');
  });

  it('maps network failures to a retryable API error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network details')));
    const delivery = new ResendEmailDelivery('re_test_key', 'Mesa <verify@example.com>');

    await expect(delivery.sendOtp({ to: 'owner@example.com', code: '123456', purpose: 'REGISTER' }))
      .rejects.toMatchObject({ code: 'EMAIL_DELIVERY_FAILED', status: 502 });
  });
});
