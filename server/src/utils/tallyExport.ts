export interface TallyDayCloseInput {
  date: string; // YYYY-MM-DD
  restaurantName: string;
  gstin?: string;
  gstPercentage: number;
  netSalesPaise: number;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  paidOrders: number;
  tenders: {
    cashPaise: number;
    upiPaise: number;
    cardPaise: number;
    roomChargePaise?: number;
    otherPaise: number;
  };
  ledgers?: {
    cash?: string;
    upi?: string;
    card?: string;
    roomCharge?: string;
    other?: string;
    sales?: string;
    cgst?: string;
    sgst?: string;
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatRupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

/**
 * Generates a balanced TallyPrime / Tally.ERP 9 XML Sales Voucher for a Day Close summary.
 * Uses Tally's standard accounting sign convention:
 * - Debit entries (ISDEEMEDPOSITIVE = Yes): negative amount
 * - Credit entries (ISDEEMEDPOSITIVE = No): positive amount
 */
export function buildTallyDayCloseXml(input: TallyDayCloseInput): string {
  const tallyDate = input.date.replace(/-/g, '');
  const companyName = escapeXml(input.restaurantName.trim() || 'Restaurant');
  const voucherNumber = escapeXml(`MESA-${tallyDate}`);

  const cashLedger = escapeXml(input.ledgers?.cash?.trim() || 'Cash');
  const upiLedger = escapeXml(input.ledgers?.upi?.trim() || 'UPI / Bank');
  const cardLedger = escapeXml(input.ledgers?.card?.trim() || 'Card / Bank');
  const roomChargeLedger = escapeXml(input.ledgers?.roomCharge?.trim() || 'Hotel Room Folio');
  const otherLedger = escapeXml(input.ledgers?.other?.trim() || 'Other Receipts');
  const salesLedger = escapeXml(input.ledgers?.sales?.trim() || 'Restaurant Sales');
  const cgstLedger = escapeXml(input.ledgers?.cgst?.trim() || 'Output CGST');
  const sgstLedger = escapeXml(input.ledgers?.sgst?.trim() || 'Output SGST');

  const debitLines: Array<{ ledger: string; paise: number }> = [
    { ledger: cashLedger, paise: input.tenders.cashPaise },
    { ledger: upiLedger, paise: input.tenders.upiPaise },
    { ledger: cardLedger, paise: input.tenders.cardPaise },
    { ledger: roomChargeLedger, paise: input.tenders.roomChargePaise ?? 0 },
    { ledger: otherLedger, paise: input.tenders.otherPaise }
  ].filter((entry) => entry.paise > 0);

  const creditLines: Array<{ ledger: string; paise: number }> = [
    { ledger: salesLedger, paise: input.taxableAmountPaise },
    { ledger: cgstLedger, paise: input.cgstPaise },
    { ledger: sgstLedger, paise: input.sgstPaise }
  ].filter((entry) => entry.paise > 0);

  const narrationParts = [
    `Mesa Day Close Sales (${input.date})`,
    `${input.paidOrders} paid orders`,
    `Cash: Rs ${formatRupees(input.tenders.cashPaise)}`,
    `UPI: Rs ${formatRupees(input.tenders.upiPaise)}`,
    `Card: Rs ${formatRupees(input.tenders.cardPaise)}`
  ];
  if (input.tenders.otherPaise > 0) {
    narrationParts.push(`Other: Rs ${formatRupees(input.tenders.otherPaise)}`);
  }
  if (input.gstin) {
    narrationParts.push(`GSTIN: ${input.gstin}`);
  }
  const narration = escapeXml(narrationParts.join(' | '));

  const ledgerXml = [
    ...debitLines.map(
      (line) => `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${line.ledger}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-${formatRupees(line.paise)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`
    ),
    ...creditLines.map(
      (line) => `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${line.ledger}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>${formatRupees(line.paise)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`
    )
  ].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${companyName}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Accounting Voucher View">
            <DATE>${tallyDate}</DATE>
            <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${voucherNumber}</VOUCHERNUMBER>
            <REFERENCE>${voucherNumber}</REFERENCE>
            <NARRATION>${narration}</NARRATION>
            <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
${ledgerXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>
`;
}
