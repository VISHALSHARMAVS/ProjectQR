import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { requireCustomer, requireCustomerQr, requirePermission, requireStaff } from '../middleware/auth.js';
import { Customer } from '../models/Customer.js';
import { DiningTable } from '../models/DiningTable.js';
import { Order } from '../models/Order.js';
import { Restaurant } from '../models/Restaurant.js';
import { Review, type ReviewDoc } from '../models/Review.js';
import { AppError } from '../utils/errors.js';
import { objectIdSchema, sanitizePlainText } from '../utils/validation.js';
import { tenantFilter } from '../utils/tenant.js';
import { getOrderSocket } from './orders.js';

export const customerReviewRouter = Router();
export const restaurantReviewRouter = Router();

const createReviewSchema = z.object({
  token: z.string().optional(),
  orderId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.string()).default([]),
  comment: z.string().trim().max(500).default(''),
  dishRatings: z.array(z.object({
    menuItemId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
    dishName: z.string().trim().optional(),
    name: z.string().trim().optional(),
    liked: z.boolean().optional(),
    thumbsUp: z.boolean().optional()
  })).default([])
});

customerReviewRouter.use(requireCustomer, requireCustomerQr);

customerReviewRouter.post('/', async (req, res) => {
  const parsed = createReviewSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Please choose a rating score.');

  const [table, restaurant, customer] = await Promise.all([
    DiningTable.findById(req.customer!.tableId).select('label'),
    Restaurant.findById(req.customer!.restaurantId).select('name googleReviewUrl brandColor'),
    Customer.findById(req.customer!.customerId).select('name phone')
  ]);

  if (!table || !restaurant) throw new AppError(404, 'NOT_FOUND', 'Table or restaurant not found.');

  const rating = parsed.data.rating;
  const sentiment = rating >= 4 ? 'POSITIVE' : rating === 3 ? 'NEUTRAL' : 'NEGATIVE';

  let orderNumber = '';
  if (parsed.data.orderId) {
    const order = await Order.findOne({
      _id: parsed.data.orderId,
      restaurantId: req.customer!.restaurantId,
      tableId: req.customer!.tableId
    }).select('orderNumber');
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found for this table.');
    if (await Review.exists({ restaurantId: req.customer!.restaurantId, orderId: parsed.data.orderId })) {
      throw new AppError(409, 'DUPLICATE_REVIEW', 'You have already submitted feedback for this order.');
    }
    orderNumber = order.orderNumber;
  }

  const mappedDishRatings = parsed.data.dishRatings.map((d) => ({
    menuItemId: d.menuItemId || null,
    name: d.dishName || d.name || 'Dish',
    thumbsUp: d.liked !== undefined ? d.liked : (d.thumbsUp !== undefined ? d.thumbsUp : true)
  }));

  const cleanComment = sanitizePlainText(parsed.data.comment);
  const cleanTags = parsed.data.tags.map((tag) => sanitizePlainText(tag)).filter(Boolean);

  const review = await Review.create({
    restaurantId: req.customer!.restaurantId,
    tableId: req.customer!.tableId,
    tableLabel: table.label,
    orderId: parsed.data.orderId || null,
    orderNumber,
    customerId: req.customer!.customerId,
    customerName: customer?.name || 'Guest',
    customerPhone: customer?.phone || '',
    rating,
    sentiment,
    tags: cleanTags,
    comment: cleanComment,
    dishRatings: mappedDishRatings,
    status: 'NEW'
  });

  const socket = getOrderSocket();

  // If negative or neutral experience (<= 3 stars), trigger instant Table-Side Manager Alert!
  if (rating <= 3) {
    socket?.to(`restaurant:${req.customer!.restaurantId}`).emit('review:alert', {
      id: String(review._id),
      tableLabel: table.label,
      rating,
      sentiment,
      tags: review.tags,
      comment: review.comment,
      customerName: review.customerName,
      createdAt: review.createdAt
    });
  }

  res.status(201).json({
    success: true,
    review: {
      id: String(review._id),
      rating: review.rating,
      sentiment: review.sentiment,
      tags: review.tags,
      comment: review.comment
    },
    googleReviewUrl: restaurant.googleReviewUrl || '',
    message: rating >= 4
      ? 'Thank you so much for your wonderful feedback! We are delighted you enjoyed your experience.'
      : 'We are sorry for the inconvenience. Our manager has been informed and is coming to assist you shortly.'
  });
});

customerReviewRouter.patch('/:id/google-click', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid review identifier.');
  await Review.updateOne(
    { _id: req.params.id, restaurantId: req.customer!.restaurantId },
    { $set: { postedToGoogle: true } }
  );
  res.json({ success: true, googleReviewClicked: true });
});

restaurantReviewRouter.use(requireStaff);

restaurantReviewRouter.get('/', requirePermission('canManageReviews'), async (req, res) => {
  const rId = new Types.ObjectId(String(req.staff!.restaurantId));

  const [reviews, summaryAgg, dishLeaderboardAgg] = await Promise.all([
    Review.find(tenantFilter(req.staff!.restaurantId))
      .sort({ createdAt: -1 })
      .limit(100) as unknown as Promise<ReviewDoc[]>,
    Review.aggregate<{
      totalReviews: number;
      totalRatingSum: number;
      positiveCount: number;
      neutralCount: number;
      negativeCount: number;
      googleRedirectCount: number;
      unresolvedComplaints: number;
      r1: number;
      r2: number;
      r3: number;
      r4: number;
      r5: number;
    }>([
      { $match: { restaurantId: rId } },
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          totalRatingSum: { $sum: '$rating' },
          positiveCount: { $sum: { $cond: [{ $eq: ['$sentiment', 'POSITIVE'] }, 1, 0] } },
          neutralCount: { $sum: { $cond: [{ $eq: ['$sentiment', 'NEUTRAL'] }, 1, 0] } },
          negativeCount: { $sum: { $cond: [{ $eq: ['$sentiment', 'NEGATIVE'] }, 1, 0] } },
          googleRedirectCount: { $sum: { $cond: [{ $eq: ['$postedToGoogle', true] }, 1, 0] } },
          unresolvedComplaints: {
            $sum: { $cond: [{ $and: [{ $ne: ['$status', 'RESOLVED'] }, { $lte: ['$rating', 3] }] }, 1, 0] }
          },
          r1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
          r2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
          r3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
          r4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
          r5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } }
        }
      }
    ]),
    Review.aggregate<{
      _id: string;
      dishName: string;
      thumbsUp: number;
      thumbsDown: number;
      totalVotes: number;
    }>([
      { $match: { restaurantId: rId } },
      { $unwind: '$dishRatings' },
      {
        $group: {
          _id: { $ifNull: [{ $toString: '$dishRatings.menuItemId' }, '$dishRatings.name'] },
          dishName: { $last: '$dishRatings.name' },
          thumbsUp: { $sum: { $cond: ['$dishRatings.thumbsUp', 1, 0] } },
          thumbsDown: { $sum: { $cond: ['$dishRatings.thumbsUp', 0, 1] } },
          totalVotes: { $sum: 1 }
        }
      },
      { $sort: { totalVotes: -1, thumbsUp: -1 } },
      { $limit: 30 }
    ])
  ]);

  const stats = summaryAgg[0];
  const totalReviews = stats?.totalReviews ?? 0;
  const positiveCount = stats?.positiveCount ?? 0;
  const googleRedirectCount = stats?.googleRedirectCount ?? 0;
  const averageRating = totalReviews > 0 ? Number(((stats?.totalRatingSum ?? 0) / totalReviews).toFixed(1)) : 5.0;
  const googleClickConversionRate = positiveCount > 0 ? Math.round((googleRedirectCount / positiveCount) * 100) : 0;

  const ratingDistribution: Record<number, number> = {
    1: stats?.r1 ?? 0,
    2: stats?.r2 ?? 0,
    3: stats?.r3 ?? 0,
    4: stats?.r4 ?? 0,
    5: stats?.r5 ?? 0
  };

  const dishLeaderboard = dishLeaderboardAgg.map((item) => ({
    dishName: item.dishName,
    thumbsUp: item.thumbsUp,
    thumbsDown: item.thumbsDown,
    totalVotes: item.totalVotes,
    satisfactionRate: item.totalVotes > 0 ? Math.round((item.thumbsUp / item.totalVotes) * 100) : 100
  }));

  res.json({
    summary: {
      averageRating,
      totalReviews,
      ratingDistribution,
      sentimentCounts: {
        POSITIVE: positiveCount,
        NEUTRAL: stats?.neutralCount ?? 0,
        NEGATIVE: stats?.negativeCount ?? 0
      },
      unresolvedComplaints: stats?.unresolvedComplaints ?? 0,
      googleClicks: googleRedirectCount,
      googleClickConversionRate
    },
    dishLeaderboard,
    reviews: reviews.map((r) => ({
      id: String(r._id),
      tableLabel: r.tableLabel,
      orderNumber: r.orderNumber,
      customerName: r.customerName,
      rating: r.rating,
      sentiment: r.sentiment,
      tags: r.tags,
      comment: r.comment,
      dishRatings: (r.dishRatings || []).map((d) => ({
        dishName: d.name,
        liked: d.thumbsUp,
        comment: ''
      })),
      googleReviewClicked: Boolean(r.postedToGoogle),
      resolved: r.status === 'RESOLVED',
      resolutionNote: r.resolutionNote || '',
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : undefined,
      createdAt: r.createdAt
    }))
  });
});

const resolveReviewSchema = z.object({
  resolutionNote: z.string().trim().min(2).max(500)
});

restaurantReviewRouter.patch('/:id/resolve', requirePermission('canManageReviews'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid review identifier.');
  const parsed = resolveReviewSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Please provide a short resolution note.');

  const review = await Review.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: req.params.id }),
    {
      $set: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        resolvedBy: req.staff!.id,
        resolutionNote: parsed.data.resolutionNote
      }
    },
    { returnDocument: 'after' }
  ) as unknown as ReviewDoc | null;

  if (!review) throw new AppError(404, 'NOT_FOUND', 'Review not found.');

  res.json({
    success: true,
    review: {
      id: String(review._id),
      resolved: true,
      status: review.status,
      resolutionNote: review.resolutionNote,
      resolvedAt: review.resolvedAt
    }
  });
});
