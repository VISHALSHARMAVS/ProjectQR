import { useState, useMemo, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  loadDemoState,
  saveDemoState,
  resetDemoState,
  type DemoState
} from '../lib/demoData';
import { money, formatTableLabel } from '../lib/format';
import { calculateDemoBill, getNextDemoOrderStatus } from '../lib/demoWorkflow';
import { playKitchenChime } from '../lib/audio';
import { DietaryBadge, Modal, Brand } from '../components/ui';
import { CategorySheet, type CategoryItem } from '../components/CategorySheet';
import { ThemeToggle } from '../components/ThemeToggle';
import type { MenuItem, MenuItemAddon, MenuItemVariant, OrderRecord } from '../types';

type DemoView = 'menu' | 'kitchen' | 'dashboard' | 'floormap';

export default function DemoPage() {
  const [state, setState] = useState<DemoState>(() => loadDemoState());
  const [activeView, setActiveView] = useState<DemoView>('menu');
  const [activeCategory, setActiveCategory] = useState('');
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [notification, setNotification] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dietaryFilter, setDietaryFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');
  const [cart, setCart] = useState<{ item: MenuItem; quantity: number; variant?: MenuItemVariant | null; addons?: MenuItemAddon[]; notes?: string }[]>([]);
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [reviewOrderOpen, setReviewOrderOpen] = useState(false);
  const [selectedVariant, setSelectedVariant] = useState<MenuItemVariant | null>(null);
  const [selectedAddons, setSelectedAddons] = useState<MenuItemAddon[]>([]);
  const [cookingNotes, setCookingNotes] = useState('');
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [kdsFilter, setKdsFilter] = useState<string>('');
  const [showTourTip, setShowTourTip] = useState(() => {
    try {
      return sessionStorage.getItem('mesa_demo_tip_dismissed') !== 'true';
    } catch {
      return true;
    }
  });

  const dismissTourTip = () => {
    setShowTourTip(false);
    try {
      sessionStorage.setItem('mesa_demo_tip_dismissed', 'true');
    } catch {}
  };

  // Persist state updates
  useEffect(() => {
    saveDemoState(state);
  }, [state]);

  const showNotification = (msg: string) => {
    setNotification(msg);
    window.setTimeout(() => setNotification(''), 6000);
  };

  const handleReset = () => {
    const fresh = resetDemoState();
    setState(fresh);
    setCart([]);
    showNotification('Demo data reset to clean initial state.');
  };

  // Cart operations
  const addToCart = (item: MenuItem, variant?: MenuItemVariant | null, addons: MenuItemAddon[] = [], notes: string = '') => {
    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (line) => line.item._id === item._id && line.variant?.name === variant?.name
      );
      if (existingIndex >= 0) {
        const next = [...prev];
        next[existingIndex] = {
          ...next[existingIndex],
          quantity: next[existingIndex].quantity + 1
        };
        return next;
      }
      return [...prev, { item, quantity: 1, variant: variant ?? null, addons, notes }];
    });
    setCustomizingItem(null);
  };

  const updateQuantity = (index: number, delta: number) => {
    setCart((prev) => {
      const next = [...prev];
      const newQty = next[index].quantity + delta;
      if (newQty <= 0) {
        return next.filter((_, i) => i !== index);
      }
      next[index] = { ...next[index], quantity: newQty };
      return next;
    });
  };

  const cartTotalPaise = useMemo(() => {
    return cart.reduce((sum, line) => {
      const unit = (line.variant ? line.variant.pricePaise : line.item.pricePaise) +
        (line.addons?.reduce((s, a) => s + a.pricePaise, 0) || 0);
      return sum + unit * line.quantity;
    }, 0);
  }, [cart]);

  const cartItemCount = useMemo(() => {
    return cart.reduce((sum, line) => sum + line.quantity, 0);
  }, [cart]);
  const demoBill = useMemo(
    () => calculateDemoBill(cartTotalPaise, state.restaurant.gstPercentage ?? 0),
    [cartTotalPaise, state.restaurant.gstPercentage]
  );

  // Place demo order
  const handlePlaceDemoOrder = () => {
    if (cart.length === 0) return;

    playKitchenChime();

    const orderNumber = `TK-${100 + state.orders.length + 1}`;
    const newOrder: OrderRecord = {
      id: `ord-demo-${Date.now()}`,
      orderNumber,
      table: { id: 'tbl-3', label: 'Table 3' },
      customer: { id: 'cust-demo', name: 'Demo Visitor' },
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: new Date().toISOString(), note: 'Sample order placed in the interactive demo' }],
      paymentStatus: 'UNPAID',
      paymentMethod: null,
      autoConfirmed: false,
      items: cart.map((line) => {
        const unit = (line.variant ? line.variant.pricePaise : line.item.pricePaise) +
          (line.addons?.reduce((s, a) => s + a.pricePaise, 0) || 0);
        return {
          menuItemId: line.item._id,
          name: line.item.name,
          unitPricePaise: unit,
          quantity: line.quantity,
          subtotalPaise: unit * line.quantity,
          selectedVariant: line.variant ?? undefined,
          selectedAddons: line.addons,
          notes: line.notes || ''
        };
      }),
      subtotalPaise: demoBill.subtotalPaise,
      totalPaise: demoBill.totalPaise,
      notes: '',
      rejectionReason: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    setState((prev) => {
      const updatedTables = prev.tables.map((t) =>
        t._id === 'tbl-3' ? { ...t, status: 'OCCUPIED' as const, activeOrdersCount: t.activeOrdersCount + 1 } : t
      );
      return {
        ...prev,
        tables: updatedTables,
        orders: [newOrder, ...prev.orders]
      };
    });

    setCart([]);
    setReviewOrderOpen(false);
    showNotification(`Sample order ${orderNumber} added to this demo. No payment was taken and no restaurant received it.`);
  };

  // KDS Status Transitions
  const advanceOrderStatus = (orderId: string) => {
    const currentOrder = state.orders.find((order) => order.id === orderId);
    const nextStatus = currentOrder ? getNextDemoOrderStatus(currentOrder.status) : null;
    if (!nextStatus) return;

    playKitchenChime();
    setState((prev) => {
      const updatedOrders = prev.orders.map((o) =>
        o.id === orderId && getNextDemoOrderStatus(o.status) === nextStatus
          ? {
              ...o,
              status: nextStatus,
              statusHistory: [
                ...o.statusHistory,
                { status: nextStatus, at: new Date().toISOString(), note: 'Updated in the interactive demo' }
              ],
              updatedAt: new Date().toISOString()
            }
          : o
      );
      return { ...prev, orders: updatedOrders };
    });
    showNotification(`Sample ticket moved to ${nextStatus.toLowerCase()}.`);
  };

  // Toggle item 86 availability
  const toggleItemAvailability = (itemId: string) => {
    setState((prev) => {
      const updatedItems = prev.items.map((it) =>
        it._id === itemId ? { ...it, available: !it.available } : it
      );
      return { ...prev, items: updatedItems };
    });
  };

  // Filtered menu items
  const filteredMenuItems = useMemo(() => {
    return state.items.filter((item) => {
      if (dietaryFilter === 'VEG' && item.dietary !== 'VEG') return false;
      if (dietaryFilter === 'NON_VEG' && item.dietary !== 'NON_VEG') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
      }
      return true;
    });
  }, [state.items, dietaryFilter, searchQuery]);

  // Demo Categories with active dishes
  const availableDemoCategories = useMemo(() => {
    return state.categories.filter((cat) => {
      return filteredMenuItems.some((item) => item.categoryId === cat._id);
    });
  }, [state.categories, filteredMenuItems]);

  const demoCategoryItems: CategoryItem[] = useMemo(() => {
    return availableDemoCategories.map((cat) => {
      const count = filteredMenuItems.filter((item) => item.categoryId === cat._id).length;
      return {
        id: cat._id,
        name: cat.name,
        description: cat.description,
        count
      };
    });
  }, [availableDemoCategories, filteredMenuItems]);

  const scrollToDemoCategory = (id: string) => {
    setActiveCategory(id);
    const target = document.getElementById(`demo-category-${id}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      target.classList.add('category-highlight-flash');
      window.setTimeout(() => target.classList.remove('category-highlight-flash'), 1200);
    }
  };

  // Operational metrics for dashboard
  const totalSalesPaise = useMemo(() => {
    return state.orders
      .filter((o) => o.paymentStatus === 'PAID')
      .reduce((sum, o) => sum + o.totalPaise, 0);
  }, [state.orders]);

  const activeOrdersCount = useMemo(() => {
    return state.orders.filter((o) => ['NEW', 'ACCEPTED', 'PREPARING', 'READY'].includes(o.status)).length;
  }, [state.orders]);

  const occupiedTablesCount = useMemo(() => {
    return state.tables.filter((t) => t.status !== 'AVAILABLE').length;
  }, [state.tables]);

  return (
    <div className="demo-shell" style={{ minHeight: '100vh', background: 'var(--bg)', color: 'var(--ink)' }}>
      {/* Top Demo Banner */}
      <header
        className="demo-header"
        style={{
          background: 'var(--paper)',
          borderBottom: '1px solid var(--line)',
          position: 'sticky',
          top: 0,
          zIndex: 100,
          boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
        }}
      >
        <div className="page-wrap demo-top-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Link to="/" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }} title="Back to home">
              <Brand />
            </Link>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn secondary small demo-reset-btn"
              onClick={handleReset}
              title="Reset sample tables and orders"
            >
              <span aria-hidden="true" style={{ fontSize: 13, marginRight: 2 }}>↻</span>
              <span className="demo-reset-label">Reset</span>
            </button>
            <ThemeToggle variant="compact" />
            <Link
              to="/register"
              className="btn small demo-trial-btn"
            >
              Try free →
            </Link>
          </div>
        </div>

        {/* View Switcher Tabs - Segmented Pill Rail */}
        <div
          className="page-wrap demo-view-switcher"
          role="tablist"
          aria-label="Demo perspective selector"
        >
          {[
            { id: 'menu', icon: '📱', label: 'Guest Menu' },
            { id: 'kitchen', icon: '🍳', label: 'Kitchen', badge: activeOrdersCount },
            { id: 'dashboard', icon: '📊', label: 'Dashboard' },
            { id: 'floormap', icon: '🗺️', label: 'Floor Map' }
          ].map((tab) => {
            const isActive = activeView === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => setActiveView(tab.id as DemoView)}
                className={`demo-tab-pill ${isActive ? 'active' : ''}`}
              >
                <span aria-hidden="true">{tab.icon}</span>
                <span>{tab.label}</span>
                {tab.badge && tab.badge > 0 ? (
                  <span className="demo-tab-badge">{tab.badge}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div
          className="page-wrap"
          role="note"
          style={{ padding: '8px 16px', color: 'var(--muted)', fontSize: 12, textAlign: 'center' }}
        >
          Demo only: sample orders, payments, and figures stay in this browser. No real payment or restaurant order is sent.
        </div>
      </header>

      {/* Floating System Notification Toast */}
      {notification && (
        <div
          role="status"
          style={{
            position: 'fixed',
            top: 96,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1000,
            background: 'var(--ink)',
            color: 'var(--paper)',
            padding: '10px 18px',
            borderRadius: 12,
            boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
            fontSize: 13,
            fontWeight: 600,
            maxWidth: 'min(92vw, 560px)',
            textAlign: 'center',
            lineHeight: 1.4,
            animation: 'fadeIn 0.2s ease-out'
          }}
        >
          {notification}
        </div>
      )}

      {/* Dismissible Guided Tour Helper Banner */}
      {showTourTip && (
        <div className="page-wrap" style={{ marginTop: 6, padding: '0 16px' }}>
          <aside
            role="note"
            className="demo-tour-banner"
            style={{
              padding: '6px 12px',
              background: 'var(--paper)',
              border: '1px solid var(--line)',
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 12,
              lineHeight: 1.4,
              color: 'var(--ink)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, overflow: 'hidden' }}>
              <span style={{ fontSize: 13, flexShrink: 0 }}>💡</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Place a sample order, then switch to <strong>Kitchen</strong> to see it appear here.
              </span>
            </div>
            <button
              type="button"
              onClick={dismissTourTip}
              title="Dismiss tip"
              aria-label="Dismiss tip"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--muted)',
                fontSize: 14,
                cursor: 'pointer',
                padding: '2px 6px',
                flexShrink: 0,
                borderRadius: 4,
                lineHeight: 1
              }}
            >
              ✕
            </button>
          </aside>
        </div>
      )}

      {/* VIEW 1: CUSTOMER QR MENU */}
      {activeView === 'menu' && (
        <main className="customer-wrap customer-page" style={{ paddingTop: 6 }}>
          <header className="customer-header demo-customer-compact-header">
            <div className="customer-header-brand">
              <div
                className="restaurant-logo"
                style={{
                  width: 32,
                  height: 32,
                  fontSize: 12,
                  borderRadius: 8,
                  fontWeight: 800,
                  flexShrink: 0
                }}
              >
                OT
              </div>
              <div style={{ minWidth: 0, overflow: 'hidden' }}>
                <h1
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    margin: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    letterSpacing: '-0.01em'
                  }}
                >
                  {state.restaurant.name}
                </h1>
                <p
                  style={{
                    margin: '1px 0 0',
                    fontSize: 11,
                    color: 'var(--muted)',
                    fontFamily: 'var(--font-mono, monospace)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  Demo table 3 · PIN 2049
                </p>
              </div>
            </div>
            <div className="customer-header-actions" style={{ flexShrink: 0 }}>
              <span
                className="pill"
                style={{
                  background: 'rgba(22, 163, 74, 0.12)',
                  color: 'var(--green)',
                  borderColor: 'rgba(22, 163, 74, 0.25)',
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '2px 7px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4
                }}
              >
                <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--green)' }} />
                Demo only
              </span>
            </div>
          </header>

          {/* Search Bar */}
          <div className="menu-search-wrap" style={{ marginTop: 6, marginBottom: 8 }}>
            <span className="menu-search-icon">🔍</span>
            <input
              type="search"
              className="menu-search-input"
              placeholder="Search sourdough pizza, starters, coolers…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search dishes"
              style={{ height: 38, fontSize: 13 }}
            />
            {searchQuery && (
              <button
                type="button"
                className="menu-search-clear"
                onClick={() => setSearchQuery('')}
              >
                ✕
              </button>
            )}
          </div>

          {/* Dietary Filters */}
          <div className="dietary-filter-bar" style={{ marginTop: 0, marginBottom: 8 }}>
            <button
              type="button"
              className={`dietary-filter-chip ${dietaryFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setDietaryFilter('ALL')}
            >
              All items
            </button>
            <button
              type="button"
              className={`dietary-filter-chip ${dietaryFilter === 'VEG' ? 'active' : ''}`}
              onClick={() => setDietaryFilter('VEG')}
            >
              <DietaryBadge type="VEG" /> Veg only
            </button>
            <button
              type="button"
              className={`dietary-filter-chip ${dietaryFilter === 'NON_VEG' ? 'active' : ''}`}
              onClick={() => setDietaryFilter('NON_VEG')}
            >
              <DietaryBadge type="NON_VEG" /> Non-veg
            </button>
          </div>

          {/* Dish List Grouped by Category */}
          {filteredMenuItems.length === 0 ? (
            <div className="surface" style={{ marginTop: 16, padding: '36px 16px', textAlign: 'center', borderRadius: 16 }}>
              <div style={{ fontSize: 36, marginBottom: 8 }} aria-hidden="true">🔍</div>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px', color: 'var(--ink)' }}>
                {searchQuery ? `No dishes found for “${searchQuery}”` : 'No dishes match this filter'}
              </h3>
              <p className="muted" style={{ fontSize: 13, margin: '0 0 16px', maxWidth: 320, marginLeft: 'auto', marginRight: 'auto' }}>
                {searchQuery ? 'Try checking your spelling or clear the search to browse all items.' : 'Try selecting “All items” to view the complete catalog.'}
              </p>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setSearchQuery('');
                  setDietaryFilter('ALL');
                }}
              >
                Reset search & filters
              </button>
            </div>
          ) : (
            <div style={{ marginTop: 16, paddingBottom: 96 }}>
              {availableDemoCategories.map((category) => {
                const categoryDishes = filteredMenuItems.filter((item) => item.categoryId === category._id);
                if (categoryDishes.length === 0) return null;

                return (
                  <section
                    className="menu-section"
                    id={`demo-category-${category._id}`}
                    key={category._id}
                    style={{ marginBottom: 28 }}
                  >
                    <div style={{ marginBottom: 12 }}>
                      <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, letterSpacing: '-0.02em', color: 'var(--ink)' }}>
                        {category.name}
                      </h2>
                      {category.description && (
                        <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                          {category.description}
                        </p>
                      )}
                    </div>

                  {categoryDishes.map((item) => {
                    const cartEntry = cart.find((c) => c.item._id === item._id);
                    const qty = cartEntry ? cartEntry.quantity : 0;
                    const hasCustomizations = (item.variants && item.variants.length > 0) || (item.addons && item.addons.length > 0);

                    return (
                      <article className={`swiggy-card ${item.available ? '' : 'is-sold-out'}`} key={item._id}>
                        <div className="swiggy-card-info">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <DietaryBadge type={item.dietary || 'VEG'} />
                            <span className="swiggy-social-badge reordered">
                              <span className="meter" /> Bestseller
                            </span>
                          </div>

                          <h3 className="swiggy-dish-title">{item.name}</h3>

                          <div className="swiggy-dish-price">
                            {money(item.pricePaise)}
                          </div>

                          <p className="swiggy-dish-desc">{item.description}</p>
                        </div>

                        <div className="swiggy-media-col">
                          <div className="swiggy-img-wrap">
                            <img src={item.imageUrl} alt={item.name} loading="lazy" />
                          </div>

                          <div className="swiggy-btn-anchor">
                            {!item.available ? (
                              <span className="swiggy-sold-out-pill">Sold out</span>
                            ) : qty === 0 ? (
                              <>
                                <button
                                  type="button"
                                  className="swiggy-add-btn"
                                  onClick={() => {
                                    if (hasCustomizations) {
                                      setCustomizingItem(item);
                                      setSelectedVariant(item.variants?.[0] ?? null);
                                      setSelectedAddons([]);
                                      setCookingNotes('');
                                    } else {
                                      addToCart(item);
                                    }
                                  }}
                                >
                                  Add +
                                </button>
                                {hasCustomizations && (
                                  <span className="swiggy-customisable-hint">Customisable</span>
                                )}
                              </>
                            ) : (
                              <div className="swiggy-stepper">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const index = cart.findIndex((c) => c.item._id === item._id);
                                    if (index >= 0) updateQuantity(index, -1);
                                  }}
                                >
                                  −
                                </button>
                                <span>{qty}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const index = cart.findIndex((c) => c.item._id === item._id);
                                    if (index >= 0) updateQuantity(index, 1);
                                  }}
                                >
                                  +
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </section>
              );
            })}
          </div>
        )}

          {/* Floating Cart Bar */}
          {cart.length > 0 && (
            <aside className="swiggy-floating-cart-bar">
              <div>
                <div className="font-mono-numbers" style={{ fontSize: 13, fontWeight: 600 }}>
                  {cartItemCount} {cartItemCount === 1 ? 'item' : 'items'} · {money(demoBill.totalPaise)}
                </div>
                <div style={{ fontSize: 11, opacity: 0.9, marginTop: 1 }}>
                  Sample table · No live payment
                </div>
              </div>
              <button
                type="button"
                className="btn"
                style={{
                  background: 'white',
                  color: 'var(--green)',
                  fontWeight: 700,
                  fontSize: 13,
                  padding: '8px 16px',
                  borderRadius: 8
                }}
                onClick={() => setReviewOrderOpen(true)}
              >
                Review order →
              </button>
            </aside>
          )}

          {/* Floating Zomato-style Menu Category FAB */}
          {availableDemoCategories.length > 0 && (
            <button
              type="button"
              className={`floating-menu-fab ${cart.length > 0 ? 'has-cart' : ''}`}
              style={{ bottom: cart.length > 0 ? 80 : 24 }}
              onClick={() => setCategoryMenuOpen(true)}
              aria-label="Open menu categories"
            >
              <span className="fab-icon" aria-hidden="true">📖</span>
              <span className="fab-label">Menu</span>
              <span className="fab-badge">{availableDemoCategories.length}</span>
            </button>
          )}

          <CategorySheet
            isOpen={categoryMenuOpen}
            onClose={() => setCategoryMenuOpen(false)}
            categories={demoCategoryItems}
            activeCategoryId={activeCategory}
            onSelectCategory={scrollToDemoCategory}
            restaurantName={state.restaurant.name}
          />

          {reviewOrderOpen && (
            <Modal title="Review your sample order" onClose={() => setReviewOrderOpen(false)} width={480}>
              <div style={{ maxHeight: '55vh', overflowY: 'auto' }}>
                <div className="notice" role="note" style={{ marginBottom: 14 }}>
                  This is a demo. No payment is taken and no real restaurant receives this order.
                </div>
                <div style={{ display: 'grid', gap: 12 }}>
                  {cart.map((line, index) => {
                    const unitPaise = (line.variant?.pricePaise ?? line.item.pricePaise) +
                      (line.addons?.reduce((sum, addon) => sum + addon.pricePaise, 0) ?? 0);
                    return (
                      <div key={`${line.item._id}-${index}`} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                          <strong>{line.quantity} × {line.item.name}</strong>
                          <strong className="font-mono-numbers">{money(unitPaise * line.quantity)}</strong>
                        </div>
                        {line.variant && <div className="muted" style={{ fontSize: 12 }}>{line.variant.name}</div>}
                        {(line.addons?.length ?? 0) > 0 && (
                          <div className="muted" style={{ fontSize: 12 }}>Extras: {line.addons?.map((addon) => addon.name).join(', ')}</div>
                        )}
                        {line.notes && <div className="muted" style={{ fontSize: 12 }}>Note: {line.notes}</div>}
                      </div>
                    );
                  })}
                </div>
                <div style={{ marginTop: 14 }}>
                  <div className="total-row"><span>Subtotal</span><strong>{money(demoBill.subtotalPaise)}</strong></div>
                  {state.restaurant.gstPercentage ? (
                    <div className="total-row">
                      <span>GST included ({state.restaurant.gstPercentage}%)</span>
                      <span>{money(demoBill.includedTaxPaise)}</span>
                    </div>
                  ) : null}
                  <div className="total-row grand"><span>Total</span><strong>{money(demoBill.totalPaise)}</strong></div>
                  <div className="muted" style={{ fontSize: 12, textAlign: 'right' }}>Payment: not collected in this demo</div>
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <button type="button" className="btn secondary" onClick={() => setReviewOrderOpen(false)}>Keep editing</button>
                <button type="button" className="btn" onClick={handlePlaceDemoOrder}>Place sample order</button>
              </div>
            </Modal>
          )}

          {/* Customization Modal */}
          {customizingItem && (
            <Modal
              title={`Customize ${customizingItem.name}`}
              onClose={() => setCustomizingItem(null)}
              width={460}
            >
              <div style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                {customizingItem.variants && customizingItem.variants.length > 0 && (
                  <div style={{ marginBottom: 18 }}>
                    <div className="eyebrow" style={{ marginBottom: 8, color: 'var(--ink)' }}>
                      Choose portion size (required)
                    </div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {customizingItem.variants.map((v) => (
                        <label
                          key={v.name}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            padding: '10px 14px',
                            border: selectedVariant?.name === v.name ? '2px solid var(--green)' : '1px solid var(--line)',
                            borderRadius: 10,
                            background: selectedVariant?.name === v.name ? 'var(--soft-green)' : 'var(--paper)',
                            cursor: 'pointer'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <input
                              type="radio"
                              name="demo-portion"
                              checked={selectedVariant?.name === v.name}
                              onChange={() => setSelectedVariant(v)}
                            />
                            <span style={{ fontSize: 14, fontWeight: 500 }}>{v.name}</span>
                          </div>
                          <span className="font-mono-numbers" style={{ fontSize: 13, fontWeight: 600 }}>{money(v.pricePaise)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {customizingItem.addons && customizingItem.addons.length > 0 && (
                  <div style={{ marginBottom: 18 }}>
                    <div className="eyebrow" style={{ marginBottom: 8, color: 'var(--ink)' }}>
                      Add extras (optional)
                    </div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {customizingItem.addons.map((a) => {
                        const isChecked = selectedAddons.some((x) => x.name === a.name);
                        return (
                          <label
                            key={a.name}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: '10px 14px',
                              border: isChecked ? '1.5px solid var(--green)' : '1px solid var(--line)',
                              borderRadius: 10,
                              background: isChecked ? 'var(--soft-green)' : 'var(--paper)',
                              cursor: 'pointer'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) setSelectedAddons((prev) => [...prev, a]);
                                  else setSelectedAddons((prev) => prev.filter((x) => x.name !== a.name));
                                }}
                              />
                              <span style={{ fontSize: 14 }}>{a.name}</span>
                            </div>
                            <span className="font-mono-numbers" style={{ fontSize: 13, color: 'var(--muted)' }}>
                              +{money(a.pricePaise)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div style={{ marginBottom: 14 }}>
                  <label htmlFor="demo-cooking-notes" className="eyebrow" style={{ display: 'block', marginBottom: 6, color: 'var(--ink)' }}>
                    Cooking instructions (optional)
                  </label>
                  <input
                    id="demo-cooking-notes"
                    type="text"
                    className="input"
                    placeholder="e.g. Less spicy, dressing on side"
                    value={cookingNotes}
                    onChange={(e) => setCookingNotes(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <button
                  type="button"
                  className="btn full"
                  onClick={() => addToCart(customizingItem, selectedVariant, selectedAddons, cookingNotes)}
                >
                  Add to table order
                </button>
              </div>
            </Modal>
          )}
        </main>
      )}

      {/* VIEW 2: KITCHEN DISPLAY SYSTEM (KDS) */}
      {activeView === 'kitchen' && (
        <main className="page-wrap" style={{ padding: '24px 16px 64px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 12 }}>
            <div>
              <span className="eyebrow" style={{ color: 'var(--orange)' }}>Sample kitchen queue</span>
              <h1 className="heading-4" style={{ margin: '2px 0 0' }}>Kitchen Display System (KDS)</h1>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="btn secondary small"
                onClick={() => playKitchenChime()}
              >
                🔔 Test chime
              </button>
            </div>
          </div>

          {/* Status Filter Tabs */}
          <div className="orders-filter-bar">
            {[
              { label: 'All active tickets', value: '' },
              { label: 'New / Accepted', value: 'NEW_ACCEPTED' },
              { label: 'Cooking', value: 'PREPARING' },
              { label: 'Ready to serve', value: 'READY' }
            ].map((tab) => {
              const count = tab.value === ''
                ? state.orders.filter((o) => o.status !== 'DELIVERED').length
                : tab.value === 'NEW_ACCEPTED'
                  ? state.orders.filter((o) => o.status === 'NEW' || o.status === 'ACCEPTED').length
                  : state.orders.filter((o) => o.status === tab.value).length;
              return (
                <button
                  key={tab.value}
                  type="button"
                  className={`orders-filter-chip ${kdsFilter === tab.value ? 'active' : ''}`}
                  onClick={() => setKdsFilter(tab.value)}
                >
                  <span>{tab.label}</span>
                  <span className="orders-count-badge">{count}</span>
                </button>
              );
            })}
          </div>

          {/* Tickets Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: 16,
              marginTop: 18
            }}
          >
            {state.orders
              .filter((o) => kdsFilter === 'NEW_ACCEPTED'
                ? o.status === 'NEW' || o.status === 'ACCEPTED'
                : kdsFilter ? o.status === kdsFilter : o.status !== 'DELIVERED')
              .map((order) => {
                const isNew = order.status === 'NEW';
                const isAccepted = order.status === 'ACCEPTED';
                const isCooking = order.status === 'PREPARING';
                const isReady = order.status === 'READY';

                return (
                  <section
                    key={order.id}
                    className="surface"
                    style={{
                      padding: 16,
                      borderRadius: 14,
                      border: isReady
                        ? '2px solid #22c55e'
                        : isCooking
                        ? '2px solid #ea580c'
                        : '1.5px solid var(--line)',
                      background: 'var(--paper)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between'
                    }}
                  >
                    <div>
                      {/* Ticket Header */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                        <div>
                          <strong className="font-mono-numbers" style={{ fontSize: 18, fontWeight: 800, color: 'var(--ink)', letterSpacing: '-0.02em', display: 'block' }}>
                            {order.orderNumber}
                          </strong>
                          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', display: 'block', marginTop: 2 }}>
                            {formatTableLabel(order.table.label)}{order.customer?.name ? ` · ${order.customer.name}` : ''}
                          </span>
                        </div>
                        <span
                          className={`pill ${isReady ? 'green' : isCooking ? 'orange' : ''}`}
                          style={{ fontSize: 11, fontWeight: 700 }}
                        >
                          {order.status}
                        </span>
                      </div>

                      {/* Items List */}
                      <div style={{ borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', padding: '10px 0', margin: '8px 0' }}>
                        {order.items.map((line, idx) => (
                          <div key={idx} style={{ marginBottom: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                              <strong style={{ fontWeight: 700 }}>
                                <span className="font-mono-numbers" style={{ color: 'var(--green)', marginRight: 5 }}>{line.quantity}x</span>
                                {line.name}
                              </strong>
                            </div>
                            {line.selectedVariant && (
                              <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                                Portion: {line.selectedVariant.name}
                              </div>
                            )}
                            {line.notes && (
                              <div style={{ fontSize: 12, color: 'var(--orange)', background: 'var(--soft-orange)', border: '1px solid var(--line)', padding: '2px 6px', borderRadius: 4, marginTop: 3 }}>
                                ✎ Note: {line.notes}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Action button */}
                    <div style={{ marginTop: 12 }}>
                      {isNew && (
                        <button
                          type="button"
                          className="btn full"
                          style={{ background: 'var(--orange)' }}
                          onClick={() => advanceOrderStatus(order.id)}
                        >
                          Accept order
                        </button>
                      )}
                      {isAccepted && (
                        <button type="button" className="btn full" onClick={() => advanceOrderStatus(order.id)}>
                          Start preparing →
                        </button>
                      )}
                      {isCooking && (
                        <button
                          type="button"
                          className="btn full"
                          style={{ background: 'var(--green)' }}
                          onClick={() => advanceOrderStatus(order.id)}
                        >
                          Mark ready to serve ✓
                        </button>
                      )}
                      {isReady && (
                        <button
                          type="button"
                          className="btn secondary full"
                          onClick={() => advanceOrderStatus(order.id)}
                        >
                          Mark delivered / clear
                        </button>
                      )}
                    </div>
                  </section>
                );
              })}
          </div>

          {/* Kitchen Stock 86 Toggle Showcase */}
          <div className="surface" style={{ marginTop: 36, padding: 20, borderRadius: 16 }}>
            <div className="eyebrow" style={{ color: 'var(--muted)' }}>Kitchen stock management</div>
            <h2 className="heading-5" style={{ margin: '4px 0 12px' }}>
              86 items on the fly during rush hours
            </h2>
            <p className="muted" style={{ fontSize: 14, margin: '0 0 16px' }}>
              When a dish runs out of ingredients, chefs toggle it off here. It instantly marks the item sold out across all customer table QR codes.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {state.items.map((it) => (
                <button
                  key={it._id}
                  type="button"
                  className={`btn small ${it.available ? 'secondary' : 'danger'}`}
                  onClick={() => toggleItemAvailability(it._id)}
                  title="Click to toggle availability"
                >
                  {it.available ? `✓ ${it.name} (In stock)` : `✕ ${it.name} (86 Sold out)`}
                </button>
              ))}
            </div>
          </div>
        </main>
      )}

      {/* VIEW 3: RESTAURANT OWNER DASHBOARD */}
      {activeView === 'dashboard' && (
        <main className="page-wrap" style={{ padding: '24px 16px 64px' }}>
          <div style={{ marginBottom: 20 }}>
            <span className="eyebrow" style={{ color: 'var(--green)' }}>Executive overview</span>
            <h1 className="heading-4" style={{ margin: '2px 0 0' }}>Restaurant Operations Dashboard</h1>
          </div>

          {/* Key Stat Cards */}
          <div className="stat-grid" style={{ marginBottom: 24 }}>
            <div className="stat-card">
              <span className="stat-caption">Sample order sales</span>
              <div className="stat-value font-mono-numbers">{money(totalSalesPaise)}</div>
              <span className="caption-3" style={{ color: 'var(--muted)', marginTop: 4, display: 'block' }}>
                Sample only · no real payments
              </span>
            </div>

            <div className="stat-card">
              <span className="stat-caption">Active kitchen tickets</span>
              <div className="stat-value font-mono-numbers">{activeOrdersCount}</div>
              <span className="caption-3" style={{ color: 'var(--muted)', marginTop: 4, display: 'block' }}>
                Average preparation: 11.4 mins (sample)
              </span>
            </div>

            <div className="stat-card">
              <span className="stat-caption">Table occupancy</span>
              <div className="stat-value font-mono-numbers">{occupiedTablesCount} / {state.tables.length}</div>
              <span className="caption-3" style={{ color: 'var(--muted)', marginTop: 4, display: 'block' }}>
                {Math.round((occupiedTablesCount / state.tables.length) * 100)}% dining capacity
              </span>
            </div>

            <div className="stat-card">
              <span className="stat-caption">Demo environment</span>
              <div className="stat-value" style={{ color: 'var(--muted)', fontSize: 24 }}>Sample data</div>
              <span className="caption-3" style={{ color: 'var(--muted)', marginTop: 4, display: 'block' }}>
                No real restaurant data or controls
              </span>
            </div>
          </div>

          {/* Recent Orders Ledger */}
          <div className="surface" style={{ padding: 20, borderRadius: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h2 className="heading-6" style={{ margin: 0 }}>Sample table orders</h2>
              <span className="caption-2" style={{ color: 'var(--muted)' }}>Sample orders · demo only</span>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Order #</th>
                    <th>Table</th>
                    <th>Customer</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th>Payment</th>
                  </tr>
                </thead>
                <tbody>
                  {state.orders.map((ord) => (
                    <tr key={ord.id}>
                      <td style={{ fontWeight: 600 }}>{ord.orderNumber}</td>
                      <td>{ord.table.label}</td>
                      <td>{ord.customer?.name || 'Table Guest'}</td>
                      <td>{ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}</td>
                      <td className="font-mono-numbers" style={{ fontWeight: 600 }}>{money(ord.totalPaise)}</td>
                      <td>
                        <span className={`pill ${ord.status === 'READY' ? 'green' : ord.status === 'PREPARING' ? 'orange' : ''}`}>
                          {ord.status}
                        </span>
                      </td>
                      <td>
                        <span style={{ color: ord.paymentStatus === 'PAID' ? 'var(--muted)' : 'var(--orange)', fontWeight: 600, fontSize: 12 }}>
                          {ord.paymentStatus === 'PAID' ? 'Simulated payment · demo' : 'Not paid · demo only'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      )}

      {/* VIEW 4: LIVE FLOOR MAP */}
      {activeView === 'floormap' && (
        <main className="page-wrap" style={{ padding: '24px 16px 64px' }}>
          <div style={{ marginBottom: 20 }}>
            <span className="eyebrow" style={{ color: 'var(--green)' }}>Dining room map</span>
            <h1 className="heading-4" style={{ margin: '2px 0 0' }}>Live Floor Map</h1>
            <p className="muted" style={{ fontSize: 14, margin: '4px 0 0' }}>
              Tap any table to inspect guest party, active orders, and table PIN.
            </p>
          </div>

          {/* Table Status Legend */}
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 20 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: '#22c55e' }} /> Available
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: '#ea580c' }} /> Occupied / Dining
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span style={{ width: 12, height: 12, borderRadius: 3, background: '#8b5cf6' }} /> Bill Requested
            </span>
          </div>

          {/* Tables Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
              gap: 16
            }}
          >
            {state.tables.map((tbl) => {
              const isOccupied = tbl.status === 'OCCUPIED';
              const isBilled = tbl.status === 'BILL_REQUESTED';
              const isSelected = selectedTableId === tbl._id;
              const matchingOrder = (isOccupied || isBilled)
                ? state.orders.find((o) => o.table.label === tbl.label && o.status !== 'DELIVERED')
                : undefined;

              return (
                <div
                  key={tbl._id}
                  className="surface"
                  onClick={() => setSelectedTableId(tbl._id)}
                  style={{
                    padding: 16,
                    borderRadius: 14,
                    border: isSelected
                      ? '2px solid var(--green)'
                      : isBilled
                      ? '2px solid #8b5cf6'
                      : isOccupied
                      ? '2px solid #ea580c'
                      : '1px solid var(--line)',
                    background: isSelected ? 'var(--soft-green)' : 'var(--paper)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <strong style={{ fontSize: 16 }}>{tbl.label}</strong>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: isBilled ? '#8b5cf6' : isOccupied ? '#ea580c' : '#22c55e'
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {isBilled ? 'Bill requested' : isOccupied ? 'Seated & ordering' : 'Ready for guests'}
                  </div>
                  {tbl.pin && (
                    <div className="font-mono-numbers" style={{ fontSize: 11, color: 'var(--green-dark)', marginTop: 6 }}>
                      PIN: {tbl.pin}
                    </div>
                  )}
                  {matchingOrder && (
                    <div style={{ marginTop: 8, fontSize: 11, color: '#ea580c', fontWeight: 600 }}>
                      Ticket {matchingOrder.orderNumber}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Selected Table Detail Inspector Modal */}
          {selectedTableId && (() => {
            const table = state.tables.find((t) => t._id === selectedTableId);
            const tableOrders = state.orders.filter((o) => o.table.label === table?.label);
            const isOccupied = table?.status === 'OCCUPIED';
            const isBilled = table?.status === 'BILL_REQUESTED';
            return (
              <Modal
                title={`${table?.label || 'Table'} Inspector`}
                onClose={() => setSelectedTableId(null)}
                width={480}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          background: isBilled ? '#8b5cf6' : isOccupied ? '#ea580c' : '#22c55e'
                        }}
                      />
                      <strong style={{ fontSize: 15 }}>
                        {isBilled ? 'Bill requested' : isOccupied ? 'Occupied / Dining' : 'Available & Ready'}
                      </strong>
                    </div>
                    {table?.pin && (
                      <span
                        className="pill font-mono-numbers"
                        style={{
                          background: 'rgba(245, 158, 11, 0.12)',
                          color: '#d97706',
                          borderColor: 'rgba(245, 158, 11, 0.3)',
                          fontSize: 12,
                          fontWeight: 700
                        }}
                      >
                        4 Digit PIN: {table.pin}
                      </span>
                    )}
                  </div>

                  <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, marginBottom: 16 }}>
                    <div className="eyebrow" style={{ marginBottom: 10, color: 'var(--ink)' }}>
                      Active Table Tickets & Orders
                    </div>
                    {tableOrders.length === 0 ? (
                      <div className="surface" style={{ padding: '16px', textAlign: 'center', color: 'var(--muted)', fontSize: 13, borderRadius: 10 }}>
                        No orders currently placed for this table.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gap: 10, maxHeight: '40vh', overflowY: 'auto' }}>
                        {tableOrders.map((ord) => (
                          <div key={ord.id} style={{ padding: 12, border: '1px solid var(--line)', borderRadius: 10, background: 'var(--paper-elevated)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700 }}>
                              <span className="font-mono-numbers">{ord.orderNumber} ({ord.status})</span>
                              <span className="font-mono-numbers" style={{ color: 'var(--green)' }}>{money(ord.totalPaise)}</span>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                              {ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Manager Table Controls */}
                  <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {table && (isOccupied || isBilled) && (
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={() => {
                          setState((prev) => ({
                            ...prev,
                            tables: prev.tables.map((t) =>
                              t._id === table._id
                                ? { ...t, status: 'AVAILABLE' as const, pin: undefined, activeOrdersCount: 0 }
                                : t
                            ),
                            orders: prev.orders.map((o) =>
                              o.table.label === table.label && o.status !== 'DELIVERED'
                                ? { ...o, status: 'DELIVERED' as const }
                                : o
                            )
                          }));
                          showNotification(`${table.label} marked available and vacated.`);
                          setSelectedTableId(null);
                        }}
                      >
                        Vacate & clear PIN
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setSelectedTableId(null)}
                    >
                      Close inspector
                    </button>
                  </div>
                </div>
              </Modal>
            );
          })()}
        </main>
      )}

      {/* Demo Footer */}
      <footer
        style={{
          borderTop: '1px solid var(--line)',
          background: 'var(--paper)',
          padding: '32px 16px',
          textAlign: 'center',
          marginTop: 64
        }}
      >
        <div className="page-wrap" style={{ maxWidth: 600 }}>
          <h3 className="heading-6" style={{ margin: '0 0 8px' }}>
            Ready to bring this speed to your restaurant?
          </h3>
          <p className="muted" style={{ fontSize: 14, margin: '0 0 18px', lineHeight: 1.5 }}>
            Mesa runs directly on your existing phones and tablets with zero upfront hardware costs.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Link to="/register" className="btn" style={{ fontWeight: 600 }}>
              Start 14 day free trial →
            </Link>
            <Link to="/" className="btn secondary">
              Back to homepage
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
