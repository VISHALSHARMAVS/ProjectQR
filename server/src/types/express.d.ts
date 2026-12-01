import type { Types } from 'mongoose';
import type { OrderStatus } from '../models/Order.js';
import type { UserPermissions, UserRole } from '../models/User.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    tokenVersion?: number;
    customerSessionId?: string;
    platformAdmin?: boolean;
  }
}

declare global {
  namespace Express {
    interface Request {
      staff?: {
        id: Types.ObjectId;
        restaurantId: Types.ObjectId;
        name: string;
        email?: string;
        phone?: string;
        role: UserRole;
        permissions?: UserPermissions;
      };
      customer?: {
        sessionId: Types.ObjectId;
        customerId: Types.ObjectId;
        restaurantId: Types.ObjectId;
        tableId: Types.ObjectId;
        tabId?: string;
        tabLabel?: string;
        isHost?: boolean;
      };
    }
  }
}

export type SafeOrderStatus = OrderStatus;
