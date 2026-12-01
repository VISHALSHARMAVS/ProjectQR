import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PaytmChecksum from 'paytmchecksum';
import { Order } from '../models/Order.js';
import {
  CashfreeAdapter,
  DirectBankAcquirerAdapter,
  PaytmAdapter,
  RazorpayAdapter,
  resolvePaymentAdapter
} from './paymentAdapters.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('paymentAdapters (Strategy + Adapter pattern)', () => {
  it('resolves the expected adapter strategy from restaurant.paymentGateway', () => {
    expect(resolvePaymentAdapter({ paymentGateway: 'razorpay' })).toBeInstanceOf(RazorpayAdapter);
    expect(resolvePaymentAdapter({ paymentGateway: 'cashfree' })).toBeInstanceOf(CashfreeAdapter);

    const custom = resolvePaymentAdapter({ paymentGateway: 'custom' });
    expect(custom).toBeInstanceOf(DirectBankAcquirerAdapter);
    expect(custom.name).toBe('custom');

    const direct = resolvePaymentAdapter({ paymentGateway: 'direct_upi' });
    expect(direct).toBeInstanceOf(DirectBankAcquirerAdapter);
    expect(direct.name).toBe('direct_upi');
  });

  it('creates a valid UPI intent for DirectBankAcquirerAdapter', async () => {
    const adapter = new DirectBankAcquirerAdapter('direct_upi');
    const order = {
      _id: '507f1f77bcf86cd799439011',
      orderNumber: 'ORD-1042',
      totalPaise: 45000
    } as unknown as import('../models/Order.js').OrderDoc;
    const restaurant = {
      name: 'Spice Garden',
      upiId: 'spice@okicici',
      webhookSecret: 'whsec_123'
    } as unknown as import('../models/Restaurant.js').RestaurantDoc;

    const intent = await adapter.createPaymentIntent(order, restaurant);
    expect(intent.mode).toBe('upi_intent');
    expect(intent.provider).toBe('direct_upi');
    expect(intent.upiId).toBe('spice@okicici');
    expect(intent.upiUri).toContain('upi://pay?');
    expect(intent.upiUri).toContain('am=450.00');
    expect(intent.supportsAutoWebhook).toBe(true);
    expect(intent.supportsManualUtr).toBe(false);
  });

  it('starts a UPI-only Paytm checkout and verifies its server-side payment status', async () => {
    const merchantKey = '1234567890123456';
    const order = {
      _id: '507f1f77bcf86cd799439011', restaurantId: '507f1f77bcf86cd799439012',
      orderNumber: 'PQR-261201-ABC1', totalPaise: 45000, customerId: '507f1f77bcf86cd799439013'
    } as unknown as import('../models/Order.js').OrderDoc;
    const restaurant = {
      name: 'Mesa Test Cafe', paymentGateway: 'paytm', gatewayEnvironment: 'sandbox',
      gatewayWebsiteName: 'WEBSTAGING', gatewayKeyId: 'TESTMID123', gatewayKeySecret: merchantKey
    } as unknown as import('../models/Restaurant.js').RestaurantDoc;
    const initiationBody = { txnToken: 'test-transaction-token', resultInfo: { resultStatus: 'S' } };
    const statusBody = {
      mid: 'TESTMID123', orderId: '', paymentMode: 'UPI', txnAmount: '450.00', txnId: 'txn-123',
      bankTxnId: 'bank-456', resultInfo: { resultStatus: 'TXN_SUCCESS', resultCode: '01' }
    };
    const updateSpy = vi.spyOn(Order, 'updateOne').mockResolvedValue({ matchedCount: 1 } as never);
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('initiateTransaction')) {
        const sent = JSON.parse(String(init?.body)) as { body: Record<string, unknown> };
        expect(sent.body.enablePaymentMode).toEqual([{ mode: 'UPI' }]);
        expect((sent.body.txnAmount as { value: string }).value).toBe('450.00');
        expect(url).toContain('securestage.paytmpayments.com');
        return Response.json({ body: initiationBody, head: { signature: await PaytmChecksum.generateSignature(JSON.stringify(initiationBody), merchantKey) } });
      }
      const sent = JSON.parse(String(init?.body)) as { body: { orderId: string } };
      statusBody.orderId = sent.body.orderId;
      const verifiedBody = { ...statusBody };
      return Response.json({ body: verifiedBody, head: { signature: await PaytmChecksum.generateSignature(JSON.stringify(verifiedBody), merchantKey) } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new PaytmAdapter();
    const intent = await adapter.createPaymentIntent(order, restaurant);
    expect(intent.mode).toBe('paytm_checkout');
    expect(intent.paytmTxnToken).toBe('test-transaction-token');
    expect(intent.paytmHost).toBe('https://securestage.paytmpayments.com');
    expect(intent.gatewayOrderId).toMatch(/^PQR261201ABC1[A-F0-9]{20}$/);
    expect(updateSpy).toHaveBeenCalledOnce();

    const status = await adapter.getTransactionStatus(intent.gatewayOrderId!, restaurant);
    expect(status.resultInfo?.resultStatus).toBe('TXN_SUCCESS');
    expect(status.paymentMode).toBe('UPI');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('verifies the Paytm callback checksum and rejects a modified callback', async () => {
    const merchantKey = '1234567890123456';
    const adapter = new PaytmAdapter();
    const restaurant = { gatewayKeyId: 'MID123', gatewayKeySecret: merchantKey } as unknown as import('../models/Restaurant.js').RestaurantDoc;
    const fields = { MID: 'MID123', ORDERID: 'PQRORDER123', STATUS: 'TXN_SUCCESS' };
    const signature = await PaytmChecksum.generateSignature(fields, merchantKey);
    expect(await adapter.verifyCallback({ ...fields, CHECKSUMHASH: signature }, restaurant)).toBe(true);
    expect(await adapter.verifyCallback({ ...fields, STATUS: 'TXN_FAILURE', CHECKSUMHASH: signature }, restaurant)).toBe(false);
  });

  it('verifies Razorpay HMAC signature and parses order.paid payload', () => {
    const adapter = new RazorpayAdapter();
    const secret = 'rzp_wh_secret_test';
    const payload = JSON.stringify({
      event: 'order.paid',
      payload: {
        order: { entity: { id: 'order_rzp_1', receipt: 'ORD-2001' } },
        payment: {
          entity: {
            id: 'pay_rzp_1',
            amount: 55000,
            method: 'upi',
            acquirer_data: { rrn: '412345678901' }
          }
        }
      }
    });
    const signature = createHmac('sha256', secret).update(payload).digest('hex');

    expect(adapter.verifySignature(payload, { 'x-razorpay-signature': signature }, secret)).toBe(true);
    expect(adapter.verifySignature(payload, { 'x-razorpay-signature': 'bad_sig' }, secret)).toBe(false);

    const parsed = adapter.parseWebhookPayload(JSON.parse(payload));
    expect(parsed).toEqual({
      ignored: false,
      orderIdentifier: 'ORD-2001',
      transactionReference: '412345678901',
      paymentId: 'pay_rzp_1',
      paymentMethod: 'UPI',
      paidAmountPaise: 55000
    });
  });

  it('verifies Cashfree timestamp+body HMAC signature and parses PAYMENT_SUCCESS_WEBHOOK', () => {
    const adapter = new CashfreeAdapter();
    const secret = 'cf_secret_test';
    const timestamp = '1700000000';
    const payload = JSON.stringify({
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: 'ORD-3001' },
        payment: {
          cf_payment_id: 987654,
          bank_reference: 'UTR99887766',
          payment_amount: 320.5,
          payment_group: 'upi'
        }
      }
    });
    const signature = createHmac('sha256', secret).update(`${timestamp}${payload}`).digest('base64');

    expect(
      adapter.verifySignature(
        payload,
        { 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature },
        secret
      )
    ).toBe(true);

    const parsed = adapter.parseWebhookPayload(JSON.parse(payload));
    expect(parsed).toEqual({
      ignored: false,
      orderIdentifier: 'ORD-3001',
      transactionReference: 'UTR99887766',
      paymentId: '987654',
      paymentMethod: 'UPI',
      paidAmountPaise: 32050
    });
  });

  it('ignores captured card payments so an UPI bill cannot be settled through another tender', () => {
    const razorpay = new RazorpayAdapter();
    const cashfree = new CashfreeAdapter();
    expect(razorpay.parseWebhookPayload({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_card_1', method: 'card', amount: 5000 } } }
    }).ignored).toBe(true);
    expect(cashfree.parseWebhookPayload({
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: { payment: { cf_payment_id: 123, payment_group: 'credit_card', payment_amount: 50 } }
    }).ignored).toBe(true);
  });
});
