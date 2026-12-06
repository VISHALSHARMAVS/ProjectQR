import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Brand } from '../components/ui';
import { ThemeToggle } from '../components/ThemeToggle';
import { ProductShowcase } from '../components/ProductShowcase';
import { TaglineReveal } from '../components/TaglineReveal';
import { SiteFooter } from '../components/SiteFooter';
import { ScrollReveal } from '../components/ScrollReveal';

interface FaqItem {
  question: string;
  answer: string;
}

const faqs: FaqItem[] = [
  {
    question: 'Does our restaurant or hotel need expensive POS hardware to use Mesa?',
    answer: 'No proprietary hardware is required. Print QR stands for your dining tables or hotel rooms, and run Mesa on any existing smartphone, tablet, laptop, or kitchen monitor through a standard web browser.'
  },
  {
    question: 'How fast can we set up our menu and go live?',
    answer: 'Under 5 minutes. Import ready-made dishes with Hindi/Marathi translations, dietary tags, and nutrition info from Mesa’s Master Menu Catalog, or add your own custom items and variants.'
  },
  {
    question: 'Does Mesa support hotel room service and "Charge to Room"?',
    answer: 'Yes. You can mark any QR as a Hotel Room, set separate Room Service prices alongside Dine-In rates, and settle bills as "Charge to Room" so your front desk can post them cleanly to guest folios.'
  },
  {
    question: 'Can friends at the same table order together—or keep separate bills?',
    answer: 'Yes. The first guest to scan receives a 4-digit table PIN. Companions who enter the PIN share the table cart and bill, while solo diners or separate parties at the same table stay isolated on their own separate tab.'
  },
  {
    question: 'Does Mesa integrate with Tally for our CA and GST accounting?',
    answer: 'Yes. From Day Close / Z-Report, you can export a balanced TallyPrime XML Sales Voucher in one click—splitting Cash, UPI, Card, Room Charge, Taxable Sales, CGST, and SGST ready for Gateway of Tally import.'
  },
  {
    question: 'How do you prevent stockouts, staff cash discrepancies, and unauthorized voids?',
    answer: 'Dish-level daily stock automatically marks items Sold Out at zero. Day Close tracks opening cash float, petty-cash pay-outs, and a full Void Audit showing who rejected each order and why—while role permissions keep margins hidden from floor staff.'
  }
];

export default function LandingPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="landing-glass-shell" style={{ color: 'var(--ink)' }}>
      {/* Floating Header */}
      <header className="landing-floating-header">
        <nav className="landing-floating-nav" aria-label="Main navigation">
          <Link to="/" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
            <Brand />
          </Link>
          <div className="landing-nav-links">
            <Link to="/demo" className="landing-nav-link">
              Live demo
            </Link>
            <a href="#workflow" className="landing-nav-link">
              Workflow
            </a>
            <a href="#showcase" className="landing-nav-link">
              Showcase
            </a>
            <a href="#benefits" className="landing-nav-link">
              Benefits
            </a>
            <a href="#how-it-works" className="landing-nav-link">
              How it works
            </a>
            <a href="#faq" className="landing-nav-link">
              FAQ
            </a>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
            <ThemeToggle variant="compact" />
            <Link className="btn secondary small landing-header-signin" to="/login">
              Sign in
            </Link>
            <Link className="btn small" to="/register" style={{ whiteSpace: 'nowrap' }}>
              <span className="desktop-only-text">Start free trial</span>
              <span className="mobile-only-text">Try free</span>
            </Link>
          </div>
        </nav>
      </header>

      <main id="main-content" style={{ position: 'relative', zIndex: 1 }}>
        {/* Above the Fold: Hero Section */}
        <section className="page-wrap" style={{ paddingTop: 'clamp(40px, 6vw, 72px)', paddingBottom: 64 }}>
          <div style={{ maxWidth: 700, margin: '0 auto', textAlign: 'center' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 16 }}>
              <span
                className="pill green"
                style={{
                  padding: '5px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                  lineHeight: 1.4
                }}
              >
                Restaurant &amp; Hotel Dining OS
              </span>
            </div>

            <h1
              className="heading-1 hero-heading-gradient"
              style={{
                margin: '0 0 16px',
                fontSize: 'clamp(32px, 6vw, 54px)',
                lineHeight: 1.15,
                letterSpacing: '-0.035em',
                overflowWrap: 'break-word',
                wordBreak: 'break-word'
              }}
            >
              The smart QR ordering &amp; floor OS for restaurants and hotels
            </h1>

            <p
              className="body-2"
              style={{
                maxWidth: 620,
                margin: '0 auto 28px',
                fontSize: 16,
                lineHeight: 1.6,
                color: 'var(--muted)'
              }}
            >
              Guests scan a table or room QR, order with 4-digit PIN protection, see smart meal upsells, and pay via UPI or Charge to Room. Orders route straight to your kitchen display—and Day Close exports straight to TallyPrime XML with 0% commission.
            </p>

            <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 12 }}>
              <Link to="/demo" className="btn" style={{ minHeight: 44, padding: '10px 22px', fontSize: 15, fontWeight: 600 }}>
                Explore interactive demo <span aria-hidden="true">→</span>
              </Link>
              <Link to="/register" className="btn secondary" style={{ minHeight: 44, padding: '10px 20px', fontSize: 15, fontWeight: 600 }}>
                Start 14-day free trial
              </Link>
            </div>

            {/* Proof Signal */}
            <div
              style={{
                marginTop: 24,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                fontSize: 13,
                color: 'var(--muted)',
                flexWrap: 'wrap',
                maxWidth: '100%',
                lineHeight: 1.5,
                textAlign: 'center'
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--green)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>For dine-in restaurants, cafes, bars &amp; hotels · 5-min Master Menu setup · 14-day free trial</span>
            </div>
          </div>

          {/* Hero Visual: Connected Operational System Preview */}
          <ScrollReveal delay={120}>
            <div
              className="glass-surface"
              style={{
                marginTop: 48,
                borderRadius: 20,
                padding: 18
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 16,
                  padding: 4
                }}
              >
                {/* Card 1: Guest Table & Room Screen */}
                <div className="glass-card" style={{ borderRadius: 12, padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span className="pill green" style={{ fontSize: 11, fontWeight: 600 }}>Guest &amp; Room QR</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--green)' }}>Table 4 · PIN Active</span>
                  </div>
                  <strong style={{ fontSize: 15, display: 'block', marginBottom: 6, color: 'var(--ink)' }}>Table &amp; Room Service Ordering</strong>
                  <p className="muted" style={{ fontSize: 13, margin: '0 0 14px', lineHeight: 1.5 }}>
                    Automatic Dine-In or Room Service pricing, dietary-safe smart upsells in cart, and instant UPI or Charge to Room billing.
                  </p>
                  <div style={{ background: 'var(--paper-elevated)', borderRadius: 8, padding: 10, border: '1px solid var(--line)', fontSize: 12, display: 'flex', justifyContent: 'space-between', color: 'var(--ink)' }}>
                    <span>Dal Makhani, 2x Garlic Naan</span>
                    <strong style={{ color: 'var(--green)' }}>₹480 · Paid</strong>
                  </div>
                </div>

                {/* Card 2: Kitchen KDS Preparation */}
                <div className="glass-card" style={{ borderRadius: 12, padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span className="pill orange" style={{ fontSize: 11, fontWeight: 600 }}>Kitchen Display</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--orange)' }}>Ticket 104 · 12–15m ETA</span>
                  </div>
                  <strong style={{ fontSize: 15, display: 'block', marginBottom: 6, color: 'var(--ink)' }}>Self-Learning Kitchen Queue</strong>
                  <p className="muted" style={{ fontSize: 13, margin: '0 0 14px', lineHeight: 1.5 }}>
                    Live tickets with audio chimes, self-learning prep ETAs, +5m rush controls, and automatic Sold-Out stock deduction.
                  </p>
                  <div style={{ background: 'var(--paper-elevated)', borderRadius: 8, padding: 10, border: '1px solid var(--line)', fontSize: 12, display: 'flex', justifyContent: 'space-between', color: 'var(--ink)' }}>
                    <span>Table 4 · Note: Mild spice</span>
                    <span className="pill orange" style={{ fontSize: 11 }}>4m in prep</span>
                  </div>
                </div>

                {/* Card 3: Dining Room & Register Control */}
                <div className="glass-card" style={{ borderRadius: 12, padding: 18 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <span className="pill" style={{ fontSize: 11, fontWeight: 600 }}>Floor &amp; Register</span>
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>~38m Avg Turnaround</span>
                  </div>
                  <strong style={{ fontSize: 15, display: 'block', marginBottom: 6, color: 'var(--ink)' }}>Pacing, Cash Drawer &amp; Tally</strong>
                  <p className="muted" style={{ fontSize: 13, margin: '0 0 14px', lineHeight: 1.5 }}>
                    Track table turnaround &amp; clearing alerts, log petty-cash pay-outs, audit voided orders, and export TallyPrime XML.
                  </p>
                  <div style={{ background: 'var(--paper-elevated)', borderRadius: 8, padding: 10, border: '1px solid var(--line)', fontSize: 12, display: 'flex', justifyContent: 'space-between', color: 'var(--ink)' }}>
                    <span>Day Close · Tally XML Ready</span>
                    <span style={{ color: 'var(--green)', fontWeight: 600 }}>6 of 8 Occupied</span>
                  </div>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </section>

        {/* Section 2: Problem to Solution */}
        <section id="workflow" style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: '64px 0', position: 'relative' }}>
          <div className="page-wrap">
            <ScrollReveal>
              <div style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center', marginBottom: 40 }}>
                <span className="pill" style={{ fontSize: 12, fontWeight: 600, marginBottom: 12, display: 'inline-block' }}>Operational Challenges</span>
                <h2 className="heading-3" style={{ margin: '8px 0 12px' }}>
                  Operational bottlenecks that slow down dining rooms
                </h2>
                <p className="muted" style={{ fontSize: 15, lineHeight: 1.6 }}>
                  Manual order-taking, paper ticket delays, and payment confusion create friction for guests and staff during peak dining hours.
                </p>
              </div>
            </ScrollReveal>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
              <ScrollReveal delay={80}>
                <div className="comparison-card-old" style={{ height: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                    <span className="pill" style={{ fontSize: 11, fontWeight: 600, color: 'var(--red)', borderColor: 'var(--red)' }}>Traditional Operations</span>
                  </div>
                  <strong style={{ fontSize: 16, display: 'block', marginBottom: 8 }}>The manual paper workflow</strong>
                  <ul style={{ paddingLeft: 18, margin: 0, fontSize: 13, lineHeight: 1.8 }}>
                    <li>Guests wait for printed menus, staff callbacks, and separate check splitting</li>
                    <li>Cash drawer float, petty-cash pay-outs, and voided bills go untracked</li>
                    <li>CAs spend hours re-entering daily Z-reports and GST splits into Tally manually</li>
                    <li>Hotels juggle separate menus and pricing for dine-in tables vs. room service</li>
                  </ul>
                </div>
              </ScrollReveal>

              <ScrollReveal delay={160}>
                <div className="comparison-card-new" style={{ height: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                    <span className="pill green" style={{ fontSize: 11, fontWeight: 600 }}>Mesa Workflow</span>
                  </div>
                  <strong style={{ fontSize: 16, display: 'block', marginBottom: 8 }}>The connected table &amp; room system</strong>
                  <ul style={{ paddingLeft: 18, margin: 0, fontSize: 13, lineHeight: 1.8 }}>
                    <li>Guests scan table or room QRs, order with smart upsells, and see live prep ETAs</li>
                    <li>Cashier Shift Control tracks opening float, pay-outs, safe drops, and voided orders</li>
                    <li>1-click TallyPrime XML export posts balanced GST vouchers straight to your CA</li>
                    <li>Dine-in &amp; Room Service rates switch automatically—with Charge to Room settlement</li>
                  </ul>
                </div>
              </ScrollReveal>
            </div>
          </div>
        </section>

        {/* Section: Live Product Showcase */}
        <section id="showcase">
          <ProductShowcase />
        </section>

        {/* Section 3: Benefits */}
        <section id="benefits" className="page-wrap" style={{ padding: '72px 0' }}>
          <ScrollReveal>
            <div style={{ maxWidth: 640, marginBottom: 44 }}>
              <span className="pill green" style={{ fontSize: 12, fontWeight: 600, marginBottom: 12, display: 'inline-block' }}>Operational Benefits</span>
              <h2 className="heading-3" style={{ margin: '8px 0 12px' }}>
                Engineered for speed, accuracy, and dining room control
              </h2>
              <p className="muted" style={{ fontSize: 15, margin: 0 }}>
                Four operational advantages designed specifically for busy dine-in restaurants, cafes, and bars.
              </p>
            </div>
          </ScrollReveal>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 18 }}>
            {[
              {
                title: '5-minute Master Menu, nutrition & upsells',
                desc: 'Import dishes with Hindi/Marathi translations, serving sizes, and optional kcal/macro nutrition info. Mesa automatically learns popular pairings and boosts cart size.'
              },
              {
                title: 'Hotel Room Service & Charge to Room',
                desc: 'Tag QRs as Dine-In Tables or Hotel Rooms with separate Room Service pricing. Settle orders as Room Charge for clean front-desk folio posting.'
              },
              {
                title: 'Cash drawer, Void Audit & Tally XML',
                desc: 'Track opening till float, petty cash pay-outs, and who voided every rejected order—then export balanced GST vouchers to TallyPrime in one click.'
              },
              {
                title: '4-digit Table PIN & role-gated security',
                desc: 'Companions share a table cart with a 4-digit PIN while walk-in strangers stay on separate bills. Floor staff never see owner margins or reports.'
              }
            ].map((b, idx) => (
              <ScrollReveal key={idx} delay={idx * 80}>
                <div className="glass-card" style={{ padding: 22, borderRadius: 16, height: '100%' }}>
                  <strong style={{ fontSize: 15, display: 'block', marginBottom: 8, color: 'var(--ink)' }}>{b.title}</strong>
                  <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
                    {b.desc}
                  </p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </section>

        {/* Section 4: How It Works */}
        <section id="how-it-works" style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: '64px 0' }}>
          <div className="page-wrap">
            <ScrollReveal>
              <div style={{ maxWidth: 640, margin: '0 auto 40px', textAlign: 'center' }}>
                <span className="pill" style={{ fontSize: 12, fontWeight: 600, marginBottom: 12, display: 'inline-block' }}>System Flow</span>
                <h2 className="heading-3" style={{ margin: '8px 0 10px' }}>
                  How Mesa operates during dinner service
                </h2>
                <p className="muted" style={{ fontSize: 15, margin: 0 }}>
                  A connected workflow from table scan to kitchen preparation and final settlement.
                </p>
              </div>
            </ScrollReveal>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 20 }}>
              {[
                {
                  title: 'Import menu & print QR stands',
                  desc: 'Load your menu from the Master Catalog in 5 minutes and generate QR codes for dining tables or hotel rooms.'
                },
                {
                  title: 'Guests scan, join PIN & order',
                  desc: 'Diners browse live stock and smart meal pairings in their browser—zero app downloads, with automatic Dine-In or Room rates.'
                },
                {
                  title: 'Kitchen preps with live ETAs',
                  desc: 'Incoming tickets chime on kitchen displays with self-learning prep times, rush alerts, and automatic stock deduction.'
                },
                {
                  title: 'Settle & export to TallyPrime',
                  desc: 'Close bills via UPI, Cash, Card, or Charge to Room, balance your cash drawer, and download TallyPrime XML at Day Close.'
                }
              ].map((s, idx) => (
                <ScrollReveal key={idx} delay={idx * 80}>
                  <div className="glass-card" style={{ padding: 22, borderRadius: 16, height: '100%' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--green)', marginBottom: 8, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                      Phase {idx + 1}
                    </div>
                    <strong style={{ fontSize: 15, display: 'block', marginBottom: 8, color: 'var(--ink)' }}>{s.title}</strong>
                    <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
                      {s.desc}
                    </p>
                  </div>
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>

        {/* Section 5: Mandatory Tagline Reveal Section */}
        <TaglineReveal />

        {/* Section 6: Core Architecture & Operational Guarantees */}
        <section style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: '64px 0' }}>
          <div className="page-wrap">
            <ScrollReveal>
              <div style={{ maxWidth: 640, marginBottom: 36 }}>
                <span className="pill green" style={{ fontSize: 12, fontWeight: 600, marginBottom: 12, display: 'inline-block' }}>Platform Standards</span>
                <h2 className="heading-3" style={{ margin: '8px 0 10px' }}>
                  Core guarantees built into the system
                </h2>
                <p className="muted" style={{ fontSize: 15, margin: 0 }}>
                  Every component is engineered around restaurant privacy, operational reliability, and transparent financial settlement.
                </p>
              </div>
            </ScrollReveal>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 20 }}>
              {[
                {
                  title: 'Restaurant-controlled bill payments',
                  desc: 'Keep online UPI disabled and let staff handle bill requests, or configure a supported payment provider for verified online checkout.'
                },
                {
                  title: 'Zero app download or guest signup',
                  desc: 'Diners open the menu instantly in any standard mobile browser. No mandatory app installations, OTP verifications, or guest login hurdles.'
                },
                {
                  title: 'Strict multi-tenant data isolation',
                  desc: 'Menus, active tickets, table PIN sessions, and daily ledgers are segregated by tenant ID. Staff accounts are gated by granular role-based permissions.'
                },
                {
                  title: 'Complete hardware independence',
                  desc: 'Runs on existing Android tablets, iPads, desktop PCs, kitchen monitors, and smartphones. No proprietary terminal leases or proprietary dongles required.'
                }
              ].map((g, idx) => (
                <ScrollReveal key={idx} delay={idx * 80}>
                  <div className="glass-card" style={{ padding: 24, borderRadius: 16, height: '100%' }}>
                    <strong style={{ fontSize: 15, display: 'block', marginBottom: 6, color: 'var(--ink)' }}>{g.title}</strong>
                    <p className="muted" style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
                      {g.desc}
                    </p>
                  </div>
                </ScrollReveal>
              ))}
            </div>
          </div>
        </section>

        {/* Section 7: FAQ (Plain Q&A for AEO) */}
        <section id="faq" className="page-wrap" style={{ padding: '72px 0', maxWidth: 760 }}>
          <ScrollReveal>
            <div style={{ textAlign: 'center', marginBottom: 40 }}>
              <span className="pill" style={{ fontSize: 12, fontWeight: 600, marginBottom: 12, display: 'inline-block' }}>Answers</span>
              <h2 className="heading-3" style={{ margin: '8px 0 10px' }}>
                Frequently asked questions
              </h2>
              <p className="muted" style={{ fontSize: 14 }}>
                Clear answers on setup, security, hardware, and operations.
              </p>
            </div>
          </ScrollReveal>

          <div style={{ display: 'grid', gap: 12 }}>
            {faqs.map((faq, idx) => (
              <ScrollReveal key={idx} delay={idx * 50}>
                <div
                  className="glass-card"
                  style={{
                    borderRadius: 14,
                    padding: '16px 20px',
                    cursor: 'pointer',
                    border: openFaq === idx ? '1px solid var(--green)' : '1px solid var(--line)'
                  }}
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 15, color: 'var(--ink)' }}>{faq.question}</strong>
                    <span style={{ fontSize: 16, color: 'var(--muted)' }}>{openFaq === idx ? '−' : '+'}</span>
                  </div>
                  {openFaq === idx && (
                    <p style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--muted)' }}>
                      {faq.answer}
                    </p>
                  )}
                </div>
              </ScrollReveal>
            ))}
          </div>
        </section>

        {/* Section 8: Risk Reversal & Final CTA (A2 #11 & #12) — Floating Glass Showcase Card */}
        <section className="page-wrap" style={{ padding: '40px 0 64px' }}>
          <ScrollReveal>
            <div className="landing-cta-glass-card">
              <h2
                className="heading-2"
                style={{
                  color: '#ffffff',
                  margin: '0 0 14px',
                  fontSize: 'clamp(28px, 4.5vw, 42px)',
                  letterSpacing: '-0.03em'
                }}
              >
                Launch your digital floor in 5 minutes
              </h2>
              <p style={{ color: 'rgba(255, 255, 255, 0.9)', fontSize: 16, lineHeight: 1.6, margin: '0 auto 28px', maxWidth: 540 }}>
                Try Mesa free for 14 days. The first 5 verified restaurants pay ₹699/month after the trial; later signups pay ₹999/month, with no order commission.
              </p>
              <div className="landing-cta-actions" style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
                <Link
                  to="/demo"
                  className="btn"
                  style={{
                    background: '#ffffff',
                    color: '#12372c',
                    minHeight: 46,
                    padding: '10px 24px',
                    fontSize: 15,
                    fontWeight: 700,
                    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.15)'
                  }}
                >
                  Explore interactive demo <span aria-hidden="true">→</span>
                </Link>
                <Link
                  to="/register"
                  className="btn secondary"
                  style={{
                    background: 'rgba(255, 255, 255, 0.12)',
                    borderColor: 'rgba(255, 255, 255, 0.4)',
                    color: '#ffffff',
                    minHeight: 46,
                    padding: '10px 24px',
                    fontSize: 15,
                    fontWeight: 600,
                    backdropFilter: 'blur(8px)'
                  }}
                >
                  Start 14 day free trial
                </Link>
              </div>
              <div style={{ marginTop: 22, fontSize: 13, color: '#86efac', fontWeight: 500, maxWidth: '100%', lineHeight: 1.5 }}>
                No credit card required · Free 14 day trial · Cancel anytime
              </div>
            </div>
          </ScrollReveal>
        </section>
      </main>

      {/* Semantic Site Footer with Glass Depth & Trust Strip */}
      <SiteFooter />
    </div>
  );
}
