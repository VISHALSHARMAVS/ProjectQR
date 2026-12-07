import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import helmet from 'helmet';
import multer from 'multer';
import session from 'express-session';
import mongoose, { Types } from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from './config/env.js';
import { Restaurant } from './models/Restaurant.js';
import { User } from './models/User.js';
import { Plan } from './models/Plan.js';
import { Subscription, subscriptionStatuses, type SubscriptionDoc } from './models/Subscription.js';
import { MasterMenuItem } from './models/MasterMenuItem.js';
import { catalogIntelRouter } from './routes/catalogIntelligence.js';
import { PlatformAdminAudit } from './models/PlatformAdminAudit.js';
import { verifyPassword } from './services/password.js';
import { DEFAULT_SUBSCRIPTION_PLAN_KEY, ensureDefaultSubscriptionPlan } from './services/subscriptionPricing.js';
import { analyzeMenuCandidates, parsePdfMenu, parseSpreadsheetMenu } from './utils/menuIngestion.js';

const menuUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });

const HOST = '127.0.0.1';
const PORT = Number(process.env.PLATFORM_ADMIN_PORT || 4174);
const EXPECTED_ORIGIN = `http://${HOST}:${PORT}`;
const adminPasswordHash = process.env.PLATFORM_ADMIN_PASSWORD_HASH || '';
const adminTotpSecret = process.env.PLATFORM_ADMIN_TOTP_SECRET || '';
const adminSessionSecret = process.env.PLATFORM_ADMIN_SESSION_SECRET || '';
const adminMongoUri = process.env.PLATFORM_ADMIN_MONGODB_URI || '';

function base32Decode(secret: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.toUpperCase().replace(/=+$/g, '').replace(/\s/g, '');
  let bits = '';
  for (const char of clean) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('PLATFORM_ADMIN_TOTP_SECRET must be a Base32 secret.');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  return Buffer.from(bytes);
}

function totpAt(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', secret).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

let lastAcceptedTotpCounter = -1;

function verifyTotp(rawSecret: Buffer, code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  const counter = Math.floor(Date.now() / 30_000);
  const candidate = Buffer.from(code);
  for (const drift of [-1, 0, 1]) {
    const matchedCounter = counter + drift;
    const expected = Buffer.from(totpAt(rawSecret, matchedCounter));
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      if (matchedCounter <= lastAcceptedTotpCounter) return false;
      lastAcceptedTotpCounter = matchedCounter;
      return true;
    }
  }
  return false;
}

function requireLocalOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.get('host') !== `${HOST}:${PORT}`) return void res.status(403).json({ error: 'Invalid host.' });
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (req.get('origin') !== EXPECTED_ORIGIN || req.get('sec-fetch-site') === 'cross-site') {
      return void res.status(403).json({ error: 'Request origin rejected.' });
    }
  }
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.session.platformAdmin === true) return next();
  return void res.status(401).json({ error: 'Sign in to continue.' });
}

function publicSubscription(subscription: SubscriptionDoc | null): Record<string, unknown> | null {
  if (!subscription) return null;
  return {
    planKey: subscription.planKey,
    pricePaise: subscription.pricePaise ?? null,
    priceTier: subscription.priceTier ?? null,
    currency: subscription.currency ?? 'INR',
    billingInterval: subscription.billingInterval ?? 'month',
    status: subscription.status,
    trialEndsAt: subscription.trialEndsAt,
    currentPeriodStart: subscription.currentPeriodStart,
    currentPeriodEnd: subscription.currentPeriodEnd,
    canceledAt: subscription.canceledAt,
    source: subscription.source,
    provider: subscription.provider,
    adminNote: subscription.adminNote,
    updatedAt: subscription.updatedAt
  };
}

async function main(): Promise<void> {
  if (env.NODE_ENV === 'production') throw new Error('The platform admin console is local-only and cannot run in production.');
  if (!adminMongoUri || !adminPasswordHash || !adminTotpSecret || adminSessionSecret.length < 32) {
    throw new Error('Set PLATFORM_ADMIN_MONGODB_URI, PLATFORM_ADMIN_PASSWORD_HASH, PLATFORM_ADMIN_TOTP_SECRET, and a 32+ character PLATFORM_ADMIN_SESSION_SECRET in the local .env file.');
  }
  if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw new Error('PLATFORM_ADMIN_PORT must be a valid non-privileged port.');
  const totpBytes = base32Decode(adminTotpSecret);
  if (totpBytes.length < 20) throw new Error('PLATFORM_ADMIN_TOTP_SECRET must decode to at least 160 bits.');

  mongoose.set('autoIndex', true);
  await mongoose.connect(adminMongoUri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000, maxPoolSize: 3, minPoolSize: 0, autoIndex: true });
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], connectSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use(requireLocalOrigin);
const ADMIN_SESSION_FILE = path.join(os.tmpdir(), 'mesa-platform-admin-sessions.json');
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

class LocalAdminSessionStore extends session.Store {
  private readAll(): Record<string, { data: session.SessionData; expiresAt: number }> {
    try {
      if (!existsSync(ADMIN_SESSION_FILE)) return {};
      const parsed = JSON.parse(readFileSync(ADMIN_SESSION_FILE, 'utf8')) as Record<string, { data: session.SessionData; expiresAt: number }>;
      const now = Date.now();
      const active: Record<string, { data: session.SessionData; expiresAt: number }> = {};
      for (const [sid, entry] of Object.entries(parsed)) {
        if (entry && entry.expiresAt > now) active[sid] = entry;
      }
      return active;
    } catch {
      return {};
    }
  }

  private writeAll(store: Record<string, { data: session.SessionData; expiresAt: number }>): void {
    try {
      writeFileSync(ADMIN_SESSION_FILE, JSON.stringify(store), { mode: 0o600 });
    } catch {
      // Best-effort local persistence
    }
  }

  get(sid: string, cb: (err?: unknown, session?: session.SessionData | null) => void): void {
    const all = this.readAll();
    cb(null, all[sid]?.data ?? null);
  }

  set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void): void {
    const all = this.readAll();
    all[sid] = { data: sess, expiresAt: Date.now() + ONE_DAY_MS };
    this.writeAll(all);
    cb?.();
  }

  destroy(sid: string, cb?: (err?: unknown) => void): void {
    const all = this.readAll();
    delete all[sid];
    this.writeAll(all);
    cb?.();
  }
}

  app.use(session({
    name: 'mesa-platform-admin.sid',
    secret: adminSessionSecret,
    resave: false,
    saveUninitialized: false,
    store: new LocalAdminSessionStore(),
    cookie: { httpOnly: true, sameSite: 'strict', secure: false, maxAge: ONE_DAY_MS, path: '/' }
  }));

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
  app.post('/api/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = z.object({ password: z.string().min(1).max(200), code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
      if (!parsed.success) return void res.status(400).json({ error: 'Enter your admin password and current authenticator code.' });
      const [validPassword, validCode] = await Promise.all([
        verifyPassword(parsed.data.password, adminPasswordHash),
        Promise.resolve(verifyTotp(totpBytes, parsed.data.code))
      ]);
      if (!validPassword || !validCode) return void res.status(401).json({ error: 'The password or authenticator code is incorrect.' });
      req.session.regenerate((error) => {
        if (error) return next(error);
        req.session.platformAdmin = true;
        req.session.save((saveError) => saveError ? next(saveError) : res.json({ authenticated: true }));
      });
    } catch (error) { next(error); }
  });

  app.post('/api/logout', requireAdmin, (req, res, next) => req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('mesa-platform-admin.sid', { httpOnly: true, sameSite: 'strict', secure: false, path: '/' });
    res.status(204).end();
  }));
  app.get('/api/me', (req, res) => res.json({ authenticated: req.session.platformAdmin === true }));

  const api = express.Router();
  api.use(requireAdmin);
  api.use('/catalog-intel', catalogIntelRouter);
  api.get('/status', (_req, res) => res.json({ version: 2 }));
  api.get('/overview', async (_req, res, next) => {
    try {
      const [restaurantCounts, subscriptionCounts] = await Promise.all([
        Restaurant.aggregate([{ $group: { _id: '$active', count: { $sum: 1 } } }]),
        Subscription.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
      ]);
      const restaurantCount = new Map(restaurantCounts.map((row) => [String(row._id), row.count as number]));
      const subscriptionCount = new Map(subscriptionCounts.map((row) => [String(row._id), row.count as number]));
      res.json({
        totalRestaurants: [...restaurantCount.values()].reduce((sum, count) => sum + count, 0),
        activeRestaurants: restaurantCount.get('true') || 0,
        pausedRestaurants: restaurantCount.get('false') || 0,
        trials: subscriptionCount.get('TRIAL') || 0,
        activeSubscriptions: subscriptionCount.get('ACTIVE') || 0,
        pastDue: subscriptionCount.get('PAST_DUE') || 0,
        suspendedSubscriptions: subscriptionCount.get('SUSPENDED') || 0
      });
    } catch (error) { next(error); }
  });

  api.get('/restaurants', async (req, res, next) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
      const page = Math.max(0, Math.min(100_000, Number.parseInt(String(req.query.page || '0'), 10) || 0));
      const state = z.enum(['all', 'active', 'paused']).catch('all').parse(req.query.state || 'all');
      const subscriptionStatus = z.enum(subscriptionStatuses).optional().safeParse(req.query.subscriptionStatus);
      if (req.query.subscriptionStatus && !subscriptionStatus.success) return void res.status(400).json({ error: 'Choose a valid subscription status.' });
      const conditions: Record<string, unknown>[] = [];
      if (state !== 'all') conditions.push({ active: state === 'active' });
      if (subscriptionStatus.success && subscriptionStatus.data) {
        const restaurantIds = await Subscription.distinct('restaurantId', { status: subscriptionStatus.data });
        conditions.push({ _id: { $in: restaurantIds } });
      }
      if (search) {
        const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const ownerIds = await User.distinct('restaurantId', {
          role: 'owner',
          $or: [ { name: { $regex: escapedSearch, $options: 'i' } }, { email: { $regex: escapedSearch, $options: 'i' } } ]
        });
        conditions.push({ $or: [
          { name: { $regex: escapedSearch, $options: 'i' } },
          { slug: { $regex: escapedSearch, $options: 'i' } },
          { _id: { $in: ownerIds } }
        ] });
      }
      const filter = conditions.length ? { $and: conditions } : {};
      const pageSize = 25;
      const [restaurants, total] = await Promise.all([
        Restaurant.find(filter).select('_id name slug active createdAt updatedAt').sort({ createdAt: -1, _id: -1 }).skip(page * pageSize).limit(pageSize).maxTimeMS(5000).lean(),
        Restaurant.countDocuments(filter).maxTimeMS(5000)
      ]);
      const ids = restaurants.map((restaurant) => restaurant._id);
      const [owners, subscriptions] = await Promise.all([
        User.find({ restaurantId: { $in: ids }, role: 'owner' }).select('restaurantId name email').lean(),
        Subscription.find({ restaurantId: { $in: ids } }).lean()
      ]);
      const ownersByRestaurant = new Map(owners.map((owner) => [String(owner.restaurantId), { name: owner.name, email: owner.email || '' }]));
      const subscriptionsByRestaurant = new Map(subscriptions.map((subscription) => [String(subscription.restaurantId), subscription]));
      res.json({ restaurants: restaurants.map((restaurant) => ({
        id: String(restaurant._id), name: restaurant.name, slug: restaurant.slug, active: restaurant.active,
        createdAt: restaurant.createdAt, owner: ownersByRestaurant.get(String(restaurant._id)) || null,
        subscription: publicSubscription(subscriptionsByRestaurant.get(String(restaurant._id)) || null)
      })), total, page, pageSize });
    } catch (error) { next(error); }
  });

  const restaurantStatusInput = z.object({
    active: z.boolean(),
    reason: z.string().trim().min(4).max(500)
  }).strict();
  api.patch('/restaurants/:id/status', async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) return void res.status(404).json({ error: 'Restaurant not found.' });
      const parsed = restaurantStatusInput.safeParse(req.body);
      if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the status and reason.' });
      const restaurantId = new Types.ObjectId(req.params.id);
      const dbSession = await mongoose.startSession();
      let result: Record<string, unknown> | null = null;
      try {
        await dbSession.withTransaction(async () => {
          const before = await Restaurant.findById(restaurantId).select('_id name active').session(dbSession).lean();
          if (!before) throw Object.assign(new Error('Restaurant not found.'), { status: 404 });
          if (before.active === parsed.data.active) throw Object.assign(new Error(`This restaurant is already ${parsed.data.active ? 'active' : 'paused'}.`), { status: 400 });
          const updated = await Restaurant.findOneAndUpdate(
            { _id: restaurantId, active: before.active },
            { $set: { active: parsed.data.active } },
            { returnDocument: 'after', session: dbSession }
          ).select('_id name active').lean();
          if (!updated) throw Object.assign(new Error('Restaurant status changed. Refresh and try again.'), { status: 409 });
          const after = { id: String(updated._id), name: updated.name, active: updated.active };
          await new PlatformAdminAudit({
            actor: 'local-platform-admin', action: parsed.data.active ? 'restaurant.activated' : 'restaurant.paused',
            targetType: 'restaurant', targetId: String(restaurantId), reason: parsed.data.reason,
            before: { id: String(before._id), name: before.name, active: before.active }, after,
            requestId: req.get('x-request-id') || ''
          }).save({ session: dbSession });
          result = { restaurant: after };
        });
      } finally { await dbSession.endSession(); }
      res.json(result);
    } catch (error) { next(error); }
  });

  api.get('/pricing', async (_req, res, next) => {
    try {
      const plan = await ensureDefaultSubscriptionPlan();
      res.json({ pricing: {
        pricePaise: plan.pricePaise,
        foundingPricePaise: plan.foundingPricePaise ?? null,
        foundingLimit: plan.foundingLimit ?? 0,
        foundingSlotsClaimed: plan.foundingSlotsClaimed ?? 0,
        trialDays: plan.trialDays ?? 14
      } });
    }
    catch (error) { next(error); }
  });

  const pricingInput = z.object({
    pricePaise: z.number().int().min(0).max(10_000_000),
    foundingPricePaise: z.number().int().min(0).max(10_000_000).nullable(),
    foundingLimit: z.number().int().min(0).max(100_000).default(0),
    trialDays: z.number().int().min(0).max(90).default(14),
    reason: z.string().trim().min(4).max(500)
  }).strict();

  api.put('/pricing', async (req, res, next) => {
    try {
      const parsed = pricingInput.safeParse(req.body);
      if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the price settings.' });
      await ensureDefaultSubscriptionPlan();
      const dbSession = await mongoose.startSession();
      let result: Record<string, unknown> | null = null;
      try {
        await dbSession.withTransaction(async () => {
          const before = await Plan.findOne({ key: DEFAULT_SUBSCRIPTION_PLAN_KEY }).session(dbSession).lean();
          const plan = await Plan.findOneAndUpdate({ key: DEFAULT_SUBSCRIPTION_PLAN_KEY }, { $set: {
            pricePaise: parsed.data.pricePaise,
            foundingPricePaise: parsed.data.foundingPricePaise, foundingLimit: parsed.data.foundingLimit,
            trialDays: parsed.data.trialDays, active: true, draft: false
          } }, { upsert: true, returnDocument: 'after', runValidators: true, session: dbSession });
          const after = {
            pricePaise: plan.pricePaise, foundingPricePaise: plan.foundingPricePaise ?? null,
            foundingLimit: plan.foundingLimit, foundingSlotsClaimed: plan.foundingSlotsClaimed,
            trialDays: plan.trialDays
          };
          const beforeValues = before ? {
            pricePaise: before.pricePaise, foundingPricePaise: before.foundingPricePaise ?? null,
            foundingLimit: before.foundingLimit, foundingSlotsClaimed: before.foundingSlotsClaimed,
            trialDays: before.trialDays
          } : null;
          await new PlatformAdminAudit({ actor: 'local-platform-admin', action: 'pricing.updated', targetType: 'plan', targetId: DEFAULT_SUBSCRIPTION_PLAN_KEY, reason: parsed.data.reason, before: beforeValues, after, requestId: req.get('x-request-id') || '' }).save({ session: dbSession });
          result = { pricing: after };
        });
      } finally { await dbSession.endSession(); }
      res.json(result);
    } catch (error) { next(error); }
  });

  const subscriptionInput = z.object({
    status: z.enum(subscriptionStatuses),
    trialEndsAt: z.string().datetime().nullable().optional(),
    currentPeriodStart: z.string().datetime().nullable().optional(),
    currentPeriodEnd: z.string().datetime().nullable().optional(),
    adminNote: z.string().trim().max(500).default(''),
    reason: z.string().trim().min(4).max(500)
  }).strict().refine((data) => {
    if (data.currentPeriodStart && data.currentPeriodEnd) {
      return new Date(data.currentPeriodEnd).getTime() >= new Date(data.currentPeriodStart).getTime();
    }
    return true;
  }, { message: 'Billing period end date must be on or after the start date.' });

  api.patch('/restaurants/:id/subscription', async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) return void res.status(404).json({ error: 'Restaurant not found.' });
      const parsed = subscriptionInput.safeParse(req.body);
      if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the subscription details.' });
      const restaurantId = new Types.ObjectId(req.params.id);
      const dbSession = await mongoose.startSession();
      let result: Record<string, unknown> | null = null;
      try {
        await dbSession.withTransaction(async () => {
          // MongoDB does not support parallel operations on one transaction session.
          const restaurant = await Restaurant.findById(restaurantId).select('_id name').session(dbSession).lean();
          const plan = await Plan.findOne({ key: DEFAULT_SUBSCRIPTION_PLAN_KEY, active: true, draft: false }).session(dbSession).lean();
          const before = await Subscription.findOne({ restaurantId }).session(dbSession).lean();
          if (!restaurant) throw Object.assign(new Error('Restaurant not found.'), { status: 404 });
          if (!plan) throw Object.assign(new Error('The Mesa price settings are unavailable. Check them in Pricing.'), { status: 400 });
          const values = {
            planKey: DEFAULT_SUBSCRIPTION_PLAN_KEY, status: parsed.data.status,
            pricePaise: before?.planKey === plan.key && typeof before.pricePaise === 'number' ? before.pricePaise : plan.pricePaise,
            priceTier: before?.planKey === plan.key && before.priceTier ? before.priceTier : 'STANDARD' as const,
            currency: 'INR' as const,
            billingInterval: before?.planKey === plan.key && before.billingInterval ? before.billingInterval : plan.billingInterval,
            trialEndsAt: parsed.data.trialEndsAt ? new Date(parsed.data.trialEndsAt) : null,
            currentPeriodStart: parsed.data.currentPeriodStart ? new Date(parsed.data.currentPeriodStart) : null,
            currentPeriodEnd: parsed.data.currentPeriodEnd ? new Date(parsed.data.currentPeriodEnd) : null,
            canceledAt: parsed.data.status === 'CANCELED' ? new Date() : null,
            source: 'manual' as const, provider: 'manual' as const,
            adminNote: parsed.data.adminNote, changedBy: 'local-platform-admin'
          };
          const subscription = await Subscription.findOneAndUpdate({ restaurantId }, { $set: values }, { upsert: true, returnDocument: 'after', runValidators: true, session: dbSession });
          const after = publicSubscription(subscription);
          await new PlatformAdminAudit({ actor: 'local-platform-admin', action: before ? 'subscription.updated' : 'subscription.created', targetType: 'subscription', targetId: String(restaurantId), reason: parsed.data.reason, before, after, requestId: req.get('x-request-id') || '' }).save({ session: dbSession });
          result = { restaurant: { id: String(restaurant._id), name: restaurant.name }, subscription: after };
        });
      } finally { await dbSession.endSession(); }
      res.json(result);
    } catch (error) { next(error); }
  });

  api.get('/audit', async (req, res, next) => {
    try {
      const page = Math.max(0, Math.min(100_000, Number.parseInt(String(req.query.page || '0'), 10) || 0));
      const events = await PlatformAdminAudit.find().sort({ createdAt: -1 }).skip(page * 50).limit(50).lean();
      res.json({ events, page, pageSize: 50 });
    } catch (error) { next(error); }
  });

  const masterMenuBaseSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).default(''),
    defaultCategoryName: z.string().trim().min(1).max(80),
    dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG'),
    servingLabel: z.string().trim().max(40).default(''),
    nutrition: z.object({
      caloriesKcal: z.number().min(0).max(10000).nullable().default(null),
      proteinG: z.number().min(0).max(1000).nullable().default(null),
      carbsG: z.number().min(0).max(1000).nullable().default(null),
      fatG: z.number().min(0).max(1000).nullable().default(null),
      fiberG: z.number().min(0).max(1000).nullable().default(null)
    }).optional(),
    suggestedPricePaise: z.number().int().min(0).max(100_000_000),
    preparationMinutes: z.number().int().min(1).max(600).nullable().default(null),
    cuisineTags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).default([]),
    jainAvailable: z.boolean().default(false),
    isPackagedGood: z.boolean().default(false),
    active: z.boolean().default(true),
    hiName: z.string().trim().max(120).default(''),
    mrName: z.string().trim().max(120).default('')
  });

  const masterMenuCreateSchema = masterMenuBaseSchema.extend({
    ean: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,32}$/, 'Dish Identification Number must be 1–32 alphanumeric characters.')
  }).strict();

  const masterMenuUpdateSchema = masterMenuBaseSchema.partial().strict();

  api.get('/master-menu', async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const filter: Record<string, unknown> = {};
      if (q) {
        const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, 'i');
        filter.$or = [{ ean: regex }, { name: regex }, { defaultCategoryName: regex }];
      }
      const [items, allEans] = await Promise.all([
        MasterMenuItem.find(filter).sort({ popularityScore: -1, defaultCategoryName: 1, name: 1 }).limit(300).lean(),
        MasterMenuItem.find().select('ean').lean()
      ]);
      const maxNumeric = allEans.reduce((max, row) => {
        return /^\d+$/.test(row.ean) && row.ean.length <= 6 ? Math.max(max, Number(row.ean)) : max;
      }, 0);
      res.json({ items, nextDishNumber: String(maxNumeric + 1) });
    } catch (error) { next(error); }
  });

  api.post('/master-menu', async (req, res, next) => {
    try {
      const parsed = masterMenuCreateSchema.safeParse(req.body);
      if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message || 'Check the master dish details.' });
      const { hiName, mrName, ...rest } = parsed.data;
      const item = await MasterMenuItem.create({
        ...rest,
        translations: { hi: { name: hiName, description: '' }, mr: { name: mrName, description: '' } }
      });
      await new PlatformAdminAudit({
        actor: 'local-platform-admin',
        action: 'master_menu.created',
        targetType: 'master_menu_item',
        targetId: item.ean,
        reason: `Added master dish "${item.name}" (#${item.ean})`,
        before: null,
        after: { ean: item.ean, name: item.name, suggestedPricePaise: item.suggestedPricePaise },
        requestId: req.get('x-request-id') || ''
      }).save();
      res.status(201).json({ item });
    } catch (error) { next(error); }
  });

  api.patch('/master-menu/:id', async (req, res, next) => {
    try {
      if (!Types.ObjectId.isValid(req.params.id)) return void res.status(404).json({ error: 'Master dish not found.' });
      if (req.body && typeof req.body === 'object' && 'ean' in req.body) {
        return void res.status(409).json({ error: 'Dish Identification Number cannot be changed once assigned.' });
      }
      const parsed = masterMenuUpdateSchema.safeParse(req.body);
      if (!parsed.success || Object.keys(parsed.data).length === 0) {
        return void res.status(400).json({ error: parsed.success ? 'Provide at least one field to update.' : parsed.error.issues[0]?.message || 'Invalid master dish update.' });
      }
      const before = await MasterMenuItem.findById(req.params.id).lean();
      if (!before) return void res.status(404).json({ error: 'Master dish not found.' });

      const { hiName, mrName, ...rest } = parsed.data;
      const updateSet: Record<string, unknown> = { ...rest };
      if (hiName !== undefined) updateSet['translations.hi.name'] = hiName;
      if (mrName !== undefined) updateSet['translations.mr.name'] = mrName;

      const updated = await MasterMenuItem.findByIdAndUpdate(
        req.params.id,
        { $set: updateSet },
        { returnDocument: 'after', runValidators: true }
      ).lean();

      await new PlatformAdminAudit({
        actor: 'local-platform-admin',
        action: 'master_menu.updated',
        targetType: 'master_menu_item',
        targetId: before.ean,
        reason: `Updated master dish "${updated?.name ?? before.name}" (#${before.ean})`,
        before: { name: before.name, suggestedPricePaise: before.suggestedPricePaise, active: before.active },
        after: updated ? { name: updated.name, suggestedPricePaise: updated.suggestedPricePaise, active: updated.active } : null,
        requestId: req.get('x-request-id') || ''
      }).save();

      res.json({ item: updated });
    } catch (error) { next(error); }
  });

  api.post('/master-menu/ingest-preview', menuUpload.single('file'), async (req, res, next) => {
    try {
      const file = req.file;
      if (!file) return void res.status(400).json({ error: 'Attach a PDF, Excel (.xlsx/.xls), or CSV menu file.' });

      const ext = path.extname(file.originalname || '').toLowerCase();
      const detected = await fileTypeFromBuffer(file.buffer);
      let parsedRows;
      if (ext === '.pdf' || file.mimetype === 'application/pdf') {
        if (detected?.mime !== 'application/pdf') {
          return void res.status(400).json({ error: 'Invalid PDF file contents. Upload a genuine PDF document.' });
        }
        parsedRows = await parsePdfMenu(file.buffer);
      } else if (ext === '.csv') {
        if (file.buffer.includes(0) || detected) {
          return void res.status(400).json({ error: 'Invalid CSV file contents. Upload a plain-text UTF-8 CSV file.' });
        }
        parsedRows = await parseSpreadsheetMenu(file.buffer, '.csv');
      } else if (ext === '.xlsx' || /spreadsheetml/i.test(file.mimetype || '')) {
        const validXlsx = detected?.mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          || detected?.mime === 'application/zip';
        if (!validXlsx) {
          return void res.status(400).json({ error: 'Invalid Excel (.xlsx) file contents.' });
        }
        parsedRows = await parseSpreadsheetMenu(file.buffer, '.xlsx');
      } else {
        return void res.status(400).json({ error: 'Unsupported file type. Upload a .pdf, .xlsx, or .csv file.' });
      }

      if (parsedRows.length === 0) {
        return void res.status(400).json({
          error: 'No dish rows with recognizable names/prices were found in this file. Ensure PDFs are text-based (not scanned images) or spreadsheets have dish name and price columns.'
        });
      }

      const existing = await MasterMenuItem.find()
        .select('ean name aliases defaultCategoryName dietary suggestedPricePaise importCount popularityScore')
        .lean();

      const maxNumeric = existing.reduce((max, row) => {
        return /^\d+$/.test(row.ean) && row.ean.length <= 6 ? Math.max(max, Number(row.ean)) : max;
      }, 0);

      const candidates = analyzeMenuCandidates(
        parsedRows,
        existing.map((item) => ({
          _id: String(item._id),
          ean: item.ean,
          name: item.name,
          aliases: Array.isArray(item.aliases) ? item.aliases : [],
          defaultCategoryName: item.defaultCategoryName,
          dietary: item.dietary,
          suggestedPricePaise: item.suggestedPricePaise,
          importCount: item.importCount,
          popularityScore: item.popularityScore
        })),
        maxNumeric + 1
      );

      res.json({
        fileName: file.originalname,
        totalRows: parsedRows.length,
        summary: {
          matched: candidates.filter((c) => c.matchStatus === 'MATCHED_EXISTING').length,
          review: candidates.filter((c) => c.matchStatus === 'REVIEW_SIMILAR').length,
          newDishes: candidates.filter((c) => c.matchStatus === 'NEW_DISH').length
        },
        candidates
      });
    } catch (error) { next(error); }
  });

  const ingestCommitSchema = z.object({
    fileName: z.string().trim().max(200).optional().default('menu-upload'),
    items: z.array(z.object({
      action: z.enum(['create', 'merge', 'skip']),
      matchedMasterId: z.string().optional().nullable(),
      ean: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,32}$/).optional(),
      name: z.string().trim().min(2).max(120),
      defaultCategoryName: z.string().trim().min(1).max(80),
      dietary: z.enum(['VEG', 'NON_VEG', 'EGG']).default('VEG'),
      suggestedPricePaise: z.number().int().min(0).max(100000000),
      description: z.string().trim().max(500).optional().default(''),
      rawVariants: z.array(z.string().trim().min(1).max(120)).optional().default([])
    })).min(1).max(500)
  });

  api.post('/master-menu/ingest-commit', async (req, res, next) => {
    try {
      const parsed = ingestCommitSchema.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid menu ingestion payload.' });
      }

      const existingAll = await MasterMenuItem.find().select('ean').lean();
      const usedEans = new Set(existingAll.map((r) => r.ean));
      let nextNum = existingAll.reduce((max, r) => (/^\d+$/.test(r.ean) && r.ean.length <= 6 ? Math.max(max, Number(r.ean)) : max), 0) + 1;

      let createdCount = 0;
      let mergedCount = 0;
      let skippedCount = 0;

      for (const entry of parsed.data.items) {
        if (entry.action === 'skip') {
          skippedCount += 1;
          continue;
        }

        if (entry.action === 'merge' && entry.matchedMasterId && Types.ObjectId.isValid(entry.matchedMasterId)) {
          const aliasSet = Array.from(new Set([entry.name, ...entry.rawVariants].map((v) => v.trim()).filter(Boolean)));
          const updated = await MasterMenuItem.findByIdAndUpdate(
            entry.matchedMasterId,
            aliasSet.length > 0 ? { $addToSet: { aliases: { $each: aliasSet } } } : {},
            { returnDocument: 'after' }
          );
          if (updated) {
            mergedCount += 1;
            continue;
          }
        }

        // Create new Master Menu item with a guaranteed unique sequential DIN
        let assignedEan = entry.ean && !usedEans.has(entry.ean) ? entry.ean : String(nextNum);
        while (usedEans.has(assignedEan)) {
          nextNum += 1;
          assignedEan = String(nextNum);
        }
        usedEans.add(assignedEan);
        if (/^\d+$/.test(assignedEan) && Number(assignedEan) >= nextNum) {
          nextNum = Number(assignedEan) + 1;
        }

        const aliases = Array.from(new Set(entry.rawVariants.filter((v) => v.toLowerCase() !== entry.name.toLowerCase())));
        await MasterMenuItem.create({
          ean: assignedEan,
          name: entry.name,
          aliases,
          defaultCategoryName: entry.defaultCategoryName,
          dietary: entry.dietary,
          suggestedPricePaise: entry.suggestedPricePaise,
          description: entry.description,
          active: true
        });
        createdCount += 1;
      }

      await new PlatformAdminAudit({
        actor: 'local-platform-admin',
        action: 'master_menu.bulk_ingested',
        targetType: 'master_menu_item',
        targetId: parsed.data.fileName,
        reason: `Ingested "${parsed.data.fileName}": ${createdCount} created, ${mergedCount} merged into existing DINs, ${skippedCount} skipped`,
        before: null,
        after: { createdCount, mergedCount, skippedCount },
        requestId: req.get('x-request-id') || ''
      }).save();

      res.json({ createdCount, mergedCount, skippedCount });
    } catch (error) { next(error); }
  });

  app.use('/api/admin', api);
  const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'admin/public');
  app.use(express.static(publicDir, { index: 'index.html', etag: false, maxAge: 0 }));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errorCode = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    const codeName = typeof error === 'object' && error !== null && 'codeName' in error ? error.codeName : undefined;
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    console.error('[local-admin] Request failed:', { name: errorName, code: errorCode, codeName });
    if (errorName === 'MulterError') {
      return void res.status(400).json({ error: errorCode === 'LIMIT_FILE_SIZE' ? 'File is too large. Upload a menu file up to 50 MB.' : 'Could not read the uploaded file.' });
    }
    const databasePermissionError = errorCode === 13 || errorCode === 8000 || codeName === 'Unauthorized';
    const duplicateError = errorCode === 11000;
    const errorMessage = error instanceof Error ? error.message : '';
    const transactionError = [20, 251, 263].includes(Number(errorCode)) || /transaction.*(not supported|replica set)|replica set.*transaction/i.test(errorMessage);
    const databaseConnectionError = ['MongooseServerSelectionError', 'MongoServerSelectionError', 'MongoNetworkError'].includes(errorName);
    const status = databasePermissionError ? 403 : duplicateError ? 409 : transactionError || databaseConnectionError ? 503 : typeof error === 'object' && error !== null && 'status' in error && (error.status === 400 || error.status === 404 || error.status === 409) ? error.status : 500;
    const message = databasePermissionError
      ? 'The Atlas admin user is missing a database permission. Check its access to restaurants, plans, subscriptions, mastermenuitems, and platformadminaudits.'
      : duplicateError
        ? 'That record already exists. Refresh the page and try again.'
        : transactionError
          ? 'This save needs MongoDB transaction support. Use MongoDB Atlas or a replica set, then restart the admin server.'
          : databaseConnectionError
            ? 'The admin server cannot reach MongoDB. Check your connection and Atlas IP access list.'
            : status !== 500 && error instanceof Error ? error.message : 'The save failed. Check the admin server terminal for the error code, then refresh before retrying.';
    if (!res.headersSent) res.status(status).json({ error: message });
  });

  const server = app.listen(PORT, HOST, () => console.info(`Private Mesa admin listening at ${EXPECTED_ORIGIN}`));
  const shutdown = (): void => {
    server.close(() => { void mongoose.disconnect().finally(() => process.exit(0)); });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  console.error('Local admin failed to start:', error instanceof Error ? error.message : 'Unknown error');
  process.exit(1);
});
