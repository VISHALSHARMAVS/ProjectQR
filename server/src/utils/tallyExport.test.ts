import { describe, expect, it } from 'vitest';
import { buildTallyDayCloseXml } from './tallyExport.js';

describe('TallyPrime XML Day Close Export', () => {
  it('generates a balanced Sales voucher XML with escaped special characters', () => {
    const xml = buildTallyDayCloseXml({
      date: '2026-12-02',
      restaurantName: 'Spice & Soul <Bistro>',
      gstin: '27AABCS1429B1ZB',
      gstPercentage: 5,
      netSalesPaise: 105000, // Rs 1050.00
      taxableAmountPaise: 100000, // Rs 1000.00
      cgstPaise: 2500, // Rs 25.00
      sgstPaise: 2500, // Rs 25.00
      paidOrders: 4,
      tenders: {
        cashPaise: 35000, // Rs 350.00
        upiPaise: 50000, // Rs 500.00
        cardPaise: 20000, // Rs 200.00
        otherPaise: 0
      }
    });

    expect(xml).toContain('<SVCURRENTCOMPANY>Spice &amp; Soul &lt;Bistro&gt;</SVCURRENTCOMPANY>');
    expect(xml).toContain('<DATE>20261202</DATE>');
    expect(xml).toContain('<VOUCHERNUMBER>MESA-20261202</VOUCHERNUMBER>');
    expect(xml).toContain('<LEDGERNAME>Cash</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>-350.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>UPI / Bank</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>-500.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Card / Bank</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>-200.00</AMOUNT>');
    expect(xml).not.toContain('<LEDGERNAME>Other Receipts</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Restaurant Sales</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>1000.00</AMOUNT>');
    expect(xml).toContain('<LEDGERNAME>Output CGST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Output SGST</LEDGERNAME>');
    expect(xml).toContain('<AMOUNT>25.00</AMOUNT>');

    const amounts = [...xml.matchAll(/<AMOUNT>(-?\d+\.\d{2})<\/AMOUNT>/g)].map((m) => Number(m[1]));
    const sum = amounts.reduce((acc, val) => acc + Math.round(val * 100), 0);
    expect(sum).toBe(0);
  });

  it('omits GST ledgers when GST percentage is 0', () => {
    const xml = buildTallyDayCloseXml({
      date: '2026-12-02',
      restaurantName: 'Chai Point',
      gstPercentage: 0,
      netSalesPaise: 25000,
      taxableAmountPaise: 25000,
      cgstPaise: 0,
      sgstPaise: 0,
      paidOrders: 2,
      tenders: {
        cashPaise: 25000,
        upiPaise: 0,
        cardPaise: 0,
        otherPaise: 0
      }
    });

    expect(xml).not.toContain('Output CGST');
    expect(xml).not.toContain('Output SGST');
    expect(xml).toContain('<AMOUNT>-250.00</AMOUNT>');
    expect(xml).toContain('<AMOUNT>250.00</AMOUNT>');
  });
});
