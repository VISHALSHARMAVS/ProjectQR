import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';

export interface BarcodeLookupPayload {
  validation: {
    valid: boolean;
    normalized: string;
    gtin14: string;
    format?: string;
    inStoreRestrictedPrefix?: boolean;
    reason?: string;
  };
  source: string;
  menuItem: { _id: string; name: string; pricePaise: number } | null;
  lookup: {
    found: boolean;
    source: string;
    gtin14: string;
    rawBarcode: string;
    barcodeFormat: string;
    barcodeValid: boolean;
    identityVerified: boolean;
    verificationStatus: string;
    product?: {
      id?: string;
      name: string;
      brand: string;
      netQuantity: string;
      categoryName: string;
      dietary: 'VEG' | 'NON_VEG' | 'EGG';
      imageUrl: string;
    };
    provenance: {
      sourceName: string;
      sourceIdentifier: string;
      sourceUrl: string;
      license: string;
      note: string;
    };
  } | null;
}

interface BarcodeScannerModalProps {
  onClose: () => void;
  onSelectProduct?: (data: { ean: string; name: string; categoryName: string; dietary: 'VEG' | 'NON_VEG' | 'EGG'; servingLabel: string }) => void;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => {
      detect: (source: HTMLVideoElement) => Promise<{ rawValue?: string }[]>;
    };
  }
}

export function BarcodeScannerModal({ onClose, onSelectProduct }: BarcodeScannerModalProps) {
  const [barcode, setBarcode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<BarcodeLookupPayload | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitName, setSubmitName] = useState('');
  const [submitBrand, setSubmitBrand] = useState('');
  const [submitQty, setSubmitQty] = useState('');
  const [submitMsg, setSubmitMsg] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const lastScannedRef = useRef<string>('');

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // Ignore cleanup errors
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const performLookup = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code) {
      setError('Enter or scan a GTIN-8, UPC-A, EAN-13, or GTIN-14 barcode.');
      return;
    }
    setLoading(true);
    setError('');
    setSubmitMsg('');
    try {
      const data = await api.get<BarcodeLookupPayload>(`/catalog-intel/barcode/${encodeURIComponent(code)}`);
      setResult(data);
      setSubmitOpen(data.source === 'not_found');
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : 'Barcode lookup failed.');
    } finally {
      setLoading(false);
    }
  }, []);

  const startCameraScan = async () => {
    setCameraError('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is unavailable in this browser. Enter the barcode manually below.');
      return;
    }

    lastScannedRef.current = '';
    const handleDetected = (rawValue: string) => {
      const value = rawValue.trim();
      if (!value || value === lastScannedRef.current) return;
      lastScannedRef.current = value;
      setBarcode(value);
      stopCamera();
      void performLookup(value);
    };

    try {
      if (window.BarcodeDetector) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        streamRef.current = stream;
        setScanning(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'code_128'] });
        const scanFrame = async () => {
          if (!streamRef.current || !videoRef.current) return;
          try {
            const detected = await detector.detect(videoRef.current);
            const value = detected[0]?.rawValue;
            if (value) {
              handleDetected(value);
              return;
            }
          } catch {
            // Ignore transient decode frame errors
          }
          rafRef.current = requestAnimationFrame(() => void scanFrame());
        };
        rafRef.current = requestAnimationFrame(() => void scanFrame());
        return;
      }

      // Fallback for desktop Windows/Firefox/iOS Safari where window.BarcodeDetector is unavailable
      if (!videoRef.current) {
        setCameraError('Camera preview element is not ready. Please try again.');
        return;
      }
      setScanning(true);
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
        import('@zxing/browser'),
        import('@zxing/library')
      ]);
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.ITF,
        BarcodeFormat.CODE_128
      ]);
      const reader = new BrowserMultiFormatReader(hints);
      const controls = await reader.decodeFromConstraints(
        { video: { facingMode: 'environment' } },
        videoRef.current,
        (decoded) => {
          const text = decoded?.getText();
          if (text) handleDetected(text);
        }
      );
      zxingControlsRef.current = controls;
    } catch {
      stopCamera();
      setCameraError('Camera permission denied or unavailable. Enter the barcode manually below.');
    }
  };

  const submitMissingProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitName.trim()) return;
    setSubmitMsg('');
    try {
      await api.post('/catalog-intel/barcode/submit', {
        barcode: barcode.trim(),
        name: submitName.trim(),
        brand: submitBrand.trim(),
        netQuantity: submitQty.trim(),
        dietary: 'VEG'
      });
      setSubmitMsg('Submitted to the Master Catalog review queue.');
      setSubmitOpen(false);
    } catch (err) {
      setSubmitMsg(err instanceof ApiError ? err.message : 'Could not submit product.');
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Barcode Scanner and Lookup">
      <div className="modal" style={{ maxWidth: 560, width: '94vw' }}>
        <div className="modal-head">
          <div>
            <h3 style={{ margin: 0 }}>Barcode Lookup &amp; Scanner</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
              Supports GTIN-8, UPC-A (12), EAN-13, and GTIN-14 with GS1 check-digit validation.
            </p>
          </div>
          <button type="button" className="btn ghost small" onClick={() => { stopCamera(); onClose(); }}>
            Close
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <input
            className="input"
            placeholder="Enter barcode (e.g. 8901058851212)"
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            style={{ flex: 1, fontFamily: 'monospace' }}
          />
          <button type="button" className="btn" disabled={loading} onClick={() => void performLookup(barcode)}>
            {loading ? 'Checking…' : 'Lookup'}
          </button>
          {!scanning ? (
            <button type="button" className="btn secondary" onClick={() => void startCameraScan()}>
              Start Camera Scan
            </button>
          ) : (
            <button type="button" className="btn danger" onClick={stopCamera}>
              Cancel Scan
            </button>
          )}
        </div>

        {cameraError && <div className="form-error" style={{ marginTop: 10 }}>{cameraError}</div>}
        <div
          style={{
            display: scanning ? 'block' : 'none',
            marginTop: 10,
            borderRadius: 10,
            overflow: 'hidden',
            border: '1px solid var(--line)',
            background: '#000'
          }}
        >
          <video ref={videoRef} playsInline muted style={{ width: '100%', maxHeight: 240, objectFit: 'cover', display: 'block' }} />
        </div>
        {error && <div className="form-error" style={{ marginTop: 10 }}>{error}</div>}

        {result && (
          <div style={{ marginTop: 14, padding: 12, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--paper-elevated)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontFamily: 'monospace', fontSize: 13 }}>
                {result.validation.format} · {result.validation.normalized}
              </strong>
              <span className="pill green">Syntax Valid</span>
            </div>

            {result.menuItem ? (
              <p style={{ margin: '8px 0 0', fontSize: 13 }}>
                Already in your restaurant menu as <strong>{result.menuItem.name}</strong>.
              </p>
            ) : result.lookup?.found && result.lookup.product ? (
              <div style={{ marginTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{result.lookup.product.name}</strong>
                  <span className={`pill ${result.lookup.identityVerified ? 'green' : 'amber'}`}>
                    {result.lookup.verificationStatus}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {result.lookup.product.brand && <>Brand: {result.lookup.product.brand} · </>}
                  {result.lookup.product.netQuantity && <>Pack: {result.lookup.product.netQuantity} · </>}
                  Source: {result.lookup.provenance.sourceName} ({result.lookup.provenance.license})
                </div>
                {onSelectProduct && (
                  <button
                    type="button"
                    className="btn small"
                    style={{ marginTop: 10 }}
                    onClick={() => {
                      onSelectProduct({
                        ean: result.lookup!.rawBarcode,
                        name: result.lookup!.product!.name,
                        categoryName: result.lookup!.product!.categoryName,
                        dietary: result.lookup!.product!.dietary,
                        servingLabel: result.lookup!.product!.netQuantity
                      });
                      stopCamera();
                      onClose();
                    }}
                  >
                    Use Product in Menu
                  </button>
                )}
              </div>
            ) : (
              <div style={{ marginTop: 8 }}>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Valid barcode, but no matching product found in Mesa or external sources.
                </p>
              </div>
            )}
          </div>
        )}

        {submitOpen && (
          <form onSubmit={(e) => void submitMissingProduct(e)} style={{ marginTop: 12, padding: 12, borderRadius: 10, border: '1px solid var(--line)' }}>
            <strong style={{ fontSize: 13 }}>Submit Missing Packaged Product</strong>
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              <input className="input" required placeholder="Product name" value={submitName} onChange={(e) => setSubmitName(e.target.value)} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <input className="input" placeholder="Brand (optional)" value={submitBrand} onChange={(e) => setSubmitBrand(e.target.value)} />
                <input className="input" placeholder="Net qty (e.g. 250 ml)" value={submitQty} onChange={(e) => setSubmitQty(e.target.value)} />
              </div>
              <button type="submit" className="btn small">Submit to Review Queue</button>
            </div>
          </form>
        )}
        {submitMsg && <p style={{ marginTop: 10, fontSize: 13, color: 'var(--green)' }}>{submitMsg}</p>}
      </div>
    </div>
  );
}
