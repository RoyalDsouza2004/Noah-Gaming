import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import UserSession from '../models/UserSession.js';
import { getSessionPolicyForRole } from '../services/sessionAuth.service.js';

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    let token = null;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. No authentication token provided.',
      });
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret && process.env.NODE_ENV === 'production') {
      return res.status(500).json({
        success: false,
        message: 'Server authentication configuration error.',
      });
    }

    const decoded = jwt.verify(
      token,
      jwtSecret || 'nexus_gaming_lounge_secret_fallback',
      { algorithms: ['HS256'] }
    );

    // Fetch user to ensure user exists and is active
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        message: 'The user belonging to this token no longer exists.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DEACTIVATED',
        message: 'Your account has been deactivated. Please contact administration.',
      });
    }

    // Validate server-side session & enforce sliding + immutable absolute expiration
    if (decoded.sid) {
      const session = await UserSession.findById(decoded.sid);
      const now = new Date();

      if (!session || session.revoked) {
        return res.status(401).json({
          success: false,
          code: 'SESSION_REVOKED',
          message: 'Your session has expired. Please log in again.',
        });
      }

      if (now > new Date(session.absoluteExpiresAt)) {
        session.revoked = true;
        session.revokedAt = now;
        session.revokedReason = 'ABSOLUTE_EXPIRY';
        await session.save();
        return res.status(401).json({
          success: false,
          code: 'SESSION_EXPIRED',
          message: 'Your session has reached its maximum lifetime. Please log in again.',
        });
      }

      if (now > new Date(session.slidingExpiresAt)) {
        session.revoked = true;
        session.revokedAt = now;
        session.revokedReason = 'SLIDING_EXPIRY';
        await session.save();
        return res.status(401).json({
          success: false,
          code: 'SESSION_EXPIRED',
          message: 'Your session has expired due to inactivity. Please log in again.',
        });
      }

      // Throttled sliding expiry extension (every 5 minutes of activity, clamped to absoluteExpiresAt)
      if (now.getTime() - new Date(session.lastActivityAt).getTime() >= 5 * 60 * 1000) {
        const policy = getSessionPolicyForRole(user.role);
        const nextSliding = new Date(
          Math.min(now.getTime() + policy.slidingMs, new Date(session.absoluteExpiresAt).getTime())
        );
        UserSession.updateOne(
          { _id: session._id, revoked: false },
          { $set: { lastActivityAt: now, slidingExpiresAt: nextSliding } }
        ).catch(() => {});
      }

      req.sessionId = session._id.toString();
    }

    req.user = user;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        code: 'SESSION_EXPIRED',
        message: 'Your session has expired. Please log in again.',
      });
    }
    return res.status(401).json({
      success: false,
      code: 'INVALID_TOKEN',
      message: 'Invalid authentication token.',
    });
  }
};
