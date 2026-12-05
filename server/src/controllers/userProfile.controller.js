import User from '../models/User.js';
import Booking from '../models/Booking.js';
import Payment from '../models/Payment.js';
import MembershipUsage from '../models/MembershipUsage.js';
import MembershipSubscription from '../models/MembershipSubscription.js';
import Notification from '../models/Notification.js';
import ActivityLog from '../models/ActivityLog.js';
import TrustedDevice from '../models/TrustedDevice.js';
import bcrypt from 'bcryptjs';
import { formatISTDate } from '../utils/timeSlots.js';
import * as notificationService from '../services/notification.service.js';
import * as sessionService from '../services/session.service.js';
import { getValidPaymentBookingFilter } from '../services/revenue.service.js';
import {
  getTrustedDeviceTokenFromRequest,
  clearTrustedDeviceCookie,
  revokeAllTrustedDevicesForUser,
} from '../services/trustedDevice.service.js';
import { revokeAllUserSessions, clearRefreshCookie } from '../services/sessionAuth.service.js';
import { deleteCloudinaryAsset } from '../services/cloudinary.service.js';
import { sendPasswordResetConfirmationEmail } from '../services/email.service.js';

/**
 * GET /api/users/profile
 * Returns authenticated customer profile
 */
export const getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('membership.planId')
      .populate('membership.subscriptionId');

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.status(200).json({
      success: true,
      data: {
        profile: {
          id: user._id,
          customerId: user.customerId || `CUST-${user._id.toString().slice(-6)}`,
          name: user.name,
          email: user.email,
          phone: user.phone,
          profilePicture: user.profilePicture || '',
          role: user.role,
          accountStatus: user.accountStatus || 'ACTIVE',
          accountCreatedAt: user.createdAt,
          accountCreatedAtIST: new Date(user.createdAt).toLocaleDateString('en-IN', {
            timeZone: 'Asia/Kolkata',
          }),
          membership: {
            status: user.membership?.status || 'NONE',
            plan: user.membership?.planId || null,
            subscription: user.membership?.subscriptionId || null,
            expiresAt: user.membership?.expiresAt || null,
            expiresAtIST: user.membership?.expiresAt
              ? new Date(user.membership.expiresAt).toLocaleDateString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })
              : null,
            remainingHours: user.membership?.remainingHours || 0,
          },
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PUT /api/users/profile
 * Updates personal profile details (Guards sensitive fields)
 */
export const updateProfile = async (req, res) => {
  try {
    const { name, phone, profilePicture } = req.body;

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (name && name.trim()) user.name = name.trim();
    if (phone && phone.trim()) {
      if (!/^[0-9]{10}$/.test(phone.trim())) {
        return res.status(400).json({
          success: false,
          message: 'Mobile number must be a valid 10-digit number',
        });
      }
      // Check duplicate phone
      const existing = await User.findOne({
        phone: phone.trim(),
        _id: { $ne: user._id },
      });
      if (existing) {
        return res.status(400).json({
          success: false,
          message: 'Phone number already registered to another account',
        });
      }
      user.phone = phone.trim();
    }
    if (profilePicture !== undefined) user.profilePicture = profilePicture;
    if (req.body.profilePicturePublicId !== undefined) user.profilePicturePublicId = req.body.profilePicturePublicId;

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        user: user.toSafeObject(),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PUT /api/users/profile/picture
 * Updates profile picture URL and Cloudinary public ID, cleaning up previous photo
 */
export const updateProfilePicture = async (req, res) => {
  try {
    const { profilePicture, profilePicturePublicId } = req.body;
    if (!profilePicture) {
      return res.status(400).json({ success: false, message: 'profilePicture URL is required.' });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    // Clean up previous Cloudinary asset safely if it changed
    if (user.profilePicturePublicId && user.profilePicturePublicId !== profilePicturePublicId) {
      await deleteCloudinaryAsset(user.profilePicturePublicId);
    }

    user.profilePicture = profilePicture;
    user.profilePicturePublicId = profilePicturePublicId || '';
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile photo updated successfully!',
      data: {
        user: user.toSafeObject(),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/users/profile/picture
 * Removes current profile photo, restores default avatar, and cleans up Cloudinary asset
 */
export const removeProfilePicture = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (user.profilePicturePublicId) {
      await deleteCloudinaryAsset(user.profilePicturePublicId);
    }

    user.profilePicture = '';
    user.profilePicturePublicId = '';
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile picture removed. Default avatar restored.',
      data: {
        user: user.toSafeObject(),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * PUT /api/users/change-password
 * Changes customer password with old password verification
 */
export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required',
      });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long',
      });
    }

    const user = await User.findById(req.user._id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Current password provided is incorrect',
      });
    }

    user.password = newPassword;
    await user.save();

    await revokeAllTrustedDevicesForUser(user._id, 'PASSWORD_CHANGED');
    await revokeAllUserSessions(user._id, 'PASSWORD_CHANGED');
    clearTrustedDeviceCookie(req, res);
    clearRefreshCookie(req, res);

    await ActivityLog.create({
      userId: user._id,
      userName: user.name,
      userRole: user.role,
      action: 'CUSTOMER_PASSWORD_CHANGED_PROFILE',
      category: 'AUTH',
      customerId: user._id,
      description: `Customer '${user.name}' changed account password from profile security settings`,
      details: { userId: user._id, email: user.email },
      ipAddress: req.ip || '127.0.0.1',
    });

    if (user.email) {
      sendPasswordResetConfirmationEmail({ user }).catch((err) =>
        console.error('[Profile Password Change Confirmation Email Error]:', err.message)
      );
    }

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/users/gaming-history
 * Returns customer gaming history with rich date filters and session status breakdown
 */
export const getGamingHistory = async (req, res) => {
  try {
    const {
      filter = 'all', // 'today', '7days', '1month', '6months', '1year', 'custom'
      startDate,
      endDate,
      status, // 'UPCOMING', 'ACTIVE', 'COMPLETED', 'CANCELLED'
      page = 1,
      limit = 20,
    } = req.query;

    const query = { customer: req.user._id };

    // Date range filter
    const now = new Date();
    if (filter === 'today') {
      const todayIST = formatISTDate(now);
      query.bookingDate = todayIST;
    } else if (filter === '7days') {
      const past7 = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      query.startAt = { $gte: past7 };
    } else if (filter === '1month') {
      const past30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      query.startAt = { $gte: past30 };
    } else if (filter === '6months') {
      const past180 = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
      query.startAt = { $gte: past180 };
    } else if (filter === '1year') {
      const past365 = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
      query.startAt = { $gte: past365 };
    } else if (filter === 'custom' && startDate) {
      query.bookingDate = {
        $gte: startDate,
        ...(endDate ? { $lte: endDate } : {}),
      };
    }

    // Session Status categorization
    if (status) {
      if (status === 'UPCOMING') {
        query.bookingStatus = 'CONFIRMED';
        query.checkInStatus = { $ne: 'CHECKED_IN' };
        query.sessionStatus = { $ne: 'ACTIVE' };
        query.startAt = { $gt: now };
      } else if (status === 'ACTIVE') {
        query.bookingStatus = { $ne: 'CANCELLED' };
        query.checkInStatus = 'CHECKED_IN';
        query.sessionStatus = 'ACTIVE';
        query.endAt = { $gt: now };
      } else if (status === 'COMPLETED') {
        query.$or = [
          { bookingStatus: 'COMPLETED' },
          { sessionStatus: 'COMPLETED' },
          { bookingStatus: 'CONFIRMED', endAt: { $lte: now } },
        ];
      } else if (status === 'CANCELLED') {
        query.bookingStatus = 'CANCELLED';
      }
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [bookings, total] = await Promise.all([
      Booking.find(query)
        .populate('device', 'name deviceCode deviceType')
        .populate('devices', 'name deviceCode deviceType')
        .populate('game', 'name thumbnail isExclusive')
        .populate('payments', 'paymentId receiptNumber amount paymentStatus paidAt')
        .sort({ startAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Booking.countDocuments(query),
    ]);

    // Categorized Summary Counts
    const [upcomingCount, activeCount, completedCount, cancelledCount] = await Promise.all([
      Booking.countDocuments({
        customer: req.user._id,
        bookingStatus: 'CONFIRMED',
        checkInStatus: { $ne: 'CHECKED_IN' },
        sessionStatus: { $ne: 'ACTIVE' },
        startAt: { $gt: now },
      }),
      Booking.countDocuments({
        customer: req.user._id,
        bookingStatus: { $ne: 'CANCELLED' },
        checkInStatus: 'CHECKED_IN',
        sessionStatus: 'ACTIVE',
        endAt: { $gt: now },
      }),
      Booking.countDocuments({
        customer: req.user._id,
        $or: [
          { bookingStatus: 'COMPLETED' },
          { sessionStatus: 'COMPLETED' },
          { bookingStatus: 'CONFIRMED', endAt: { $lte: now } },
        ],
      }),
      Booking.countDocuments({ customer: req.user._id, bookingStatus: 'CANCELLED' }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        bookings,
        counts: {
          totalSessions: total,
          upcoming: upcomingCount,
          active: activeCount,
          completed: completedCount,
          cancelled: cancelledCount,
        },
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/users/payment-history
 * Returns customer's complete payment transactions and receipts
 */
export const getPaymentHistory = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [payments, total] = await Promise.all([
      Payment.find({ customer: req.user._id })
        .populate({
          path: 'booking',
          select: 'bookingId bookingDate startTime endTime duration numberOfPlayers device game totalAmount amountPaid balanceRemaining',
          populate: [
            { path: 'device', select: 'name deviceCode deviceType' },
            { path: 'game', select: 'name isExclusive thumbnail' },
          ],
        })
        .populate('membershipPlan', 'name validityDuration validityUnit isUnlimited price')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Payment.countDocuments({ customer: req.user._id }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        payments,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          pages: Math.ceil(total / parseInt(limit)),
        },
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/users/dashboard
 * Aggregated Customer Dashboard metrics & quick data
 */
export const getCustomerDashboard = async (req, res) => {
  try {
    const userId = req.user._id;
    const now = new Date();
    const todayIST = formatISTDate(now);
    const validPaymentFilter = await getValidPaymentBookingFilter();

    const [user, totalSessions, upcomingBookings, recentBookings, payments, todayUsages, activeGamingSessions] =
      await Promise.all([
        User.findById(userId)
          .populate('membership.planId')
          .populate('membership.subscriptionId'),
        Booking.countDocuments({ customer: userId }),
        Booking.find({
          customer: userId,
          bookingStatus: 'CONFIRMED',
          checkInStatus: { $ne: 'CHECKED_IN' },
          sessionStatus: { $ne: 'ACTIVE' },
          startAt: { $gte: now },
        })
          .populate('device', 'name deviceCode')
          .populate('devices', 'name deviceCode')
          .populate('game', 'name thumbnail')
          .sort({ startAt: 1 })
          .limit(3),
        Booking.find({ customer: userId })
          .populate('device', 'name deviceCode')
          .populate('devices', 'name deviceCode')
          .populate('game', 'name thumbnail')
          .sort({ createdAt: -1 })
          .limit(5),
        Payment.find({
          customer: userId,
          paymentStatus: { $in: ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'] },
          ...validPaymentFilter,
        })
          .sort({ paidAt: -1, createdAt: -1 })
          .limit(5),
        MembershipUsage.find({
          customer: userId,
          usageDate: todayIST,
          status: { $ne: 'CANCELLED' },
        }),
        sessionService.getActiveSessions({ customerId: userId }).catch(() => []),
      ]);

    const activeSession = activeGamingSessions.length > 0 ? activeGamingSessions[0] : null;

    // Calculate daily allowance remaining
    let dailyAllowanceMinutes = 0;
    let dailyUsedMinutes = 0;
    let dailyRemainingMinutes = 0;

    if (user.membership?.planId?.dailyUsageLimit) {
      dailyAllowanceMinutes = user.membership.planId.dailyUsageLimit;
      dailyUsedMinutes = todayUsages.reduce((sum, u) => sum + (u.duration || 0), 0);
      dailyRemainingMinutes = Math.max(0, dailyAllowanceMinutes - dailyUsedMinutes);
    }

    // Calculate lifetime total spent (online + offline/counter, net of refunds, excluding deleted/cancelled refs)
    const spendAgg = await Payment.aggregate([
      {
        $match: {
          customer: userId,
          paymentStatus: { $in: ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED'] },
          ...validPaymentFilter,
        },
      },
      {
        $group: {
          _id: null,
          netPaise: {
            $sum: {
              $max: [0, { $subtract: ['$amount', { $ifNull: ['$refundedAmount', 0] }] }],
            },
          },
          onlinePaise: {
            $sum: {
              $cond: [
                { $eq: ['$paymentGateway', 'RAZORPAY'] },
                { $max: [0, { $subtract: ['$amount', { $ifNull: ['$refundedAmount', 0] }] }] },
                0,
              ],
            },
          },
          offlinePaise: {
            $sum: {
              $cond: [
                { $ne: ['$paymentGateway', 'RAZORPAY'] },
                { $max: [0, { $subtract: ['$amount', { $ifNull: ['$refundedAmount', 0] }] }] },
                0,
              ],
            },
          },
        },
      },
    ]);

    const totalSpentPaise = spendAgg[0]?.netPaise || 0;
    const onlineSpentPaise = spendAgg[0]?.onlinePaise || 0;
    const offlineSpentPaise = spendAgg[0]?.offlinePaise || 0;

    // Outstanding unpaid bookings
    const outstandingBookings = await Booking.find({
      customer: userId,
      bookingStatus: { $ne: 'CANCELLED' },
      balanceRemaining: { $gt: 0 },
    });

    res.status(200).json({
      success: true,
      data: {
        customer: {
          id: user._id,
          customerId: user.customerId || `CUST-${user._id.toString().slice(-6)}`,
          name: user.name,
          email: user.email,
          phone: user.phone,
          profilePicture: user.profilePicture,
          membership: {
            status: user.membership?.status || 'NONE',
            planName: user.membership?.planId?.name || 'No Active Plan',
            isUnlimited: user.membership?.planId?.isUnlimited || false,
            expiresAt: user.membership?.expiresAt,
            expiresAtIST: user.membership?.expiresAt
              ? new Date(user.membership.expiresAt).toLocaleDateString('en-IN', {
                  timeZone: 'Asia/Kolkata',
                })
              : null,
            dailyAllowanceMinutes,
            dailyUsedMinutes,
            dailyRemainingMinutes,
            dailyRemainingHours: (dailyRemainingMinutes / 60).toFixed(1),
          },
        },
        metrics: {
          totalGamingSessions: totalSessions,
          upcomingBookingsCount: upcomingBookings.length,
          totalSpentPaise,
          totalSpentRupees: Number((totalSpentPaise / 100).toFixed(2)),
          onlineSpentPaise,
          onlineSpentRupees: Number((onlineSpentPaise / 100).toFixed(2)),
          offlineSpentPaise,
          offlineSpentRupees: Number((offlineSpentPaise / 100).toFixed(2)),
          outstandingBalanceRupees:
            outstandingBookings.reduce((sum, b) => sum + (b.balanceRemaining || 0), 0) / 100,
        },
        activeSession,
        upcomingBookings,
        recentBookings,
        recentPayments: payments,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * Notifications Controller Handlers
 */
export const getNotifications = async (req, res) => {
  try {
    const data = await notificationService.getUserNotifications(req.user, req.query);
    res.status(200).json({
      success: true,
      data: {
        notifications: data.notifications,
        unreadCount: data.pagination.unread,
        pagination: data.pagination,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

export const markNotificationRead = async (req, res) => {
  try {
    const notification = await notificationService.markAsRead(req.params.id, req.user);
    res.status(200).json({ success: true, data: { notification } });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, message: err.message });
  }
};

export const markAllNotificationsRead = async (req, res) => {
  try {
    const result = await notificationService.markAllAsRead(req.user);
    res.status(200).json({ success: true, message: 'All notifications marked as read', data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/users/trusted-devices
 * Lists active (non-revoked, non-expired) trusted devices for the authenticated customer.
 * Never exposes raw tokens or token hashes.
 */
export const getTrustedDevices = async (req, res) => {
  try {
    if (req.user.role !== 'customer') {
      return res.status(403).json({
        success: false,
        message: 'Trusted devices are only available for customer accounts.',
      });
    }

    const rawToken = getTrustedDeviceTokenFromRequest(req);
    const currentHash = rawToken ? TrustedDevice.hashToken(rawToken) : null;

    const devices = await TrustedDevice.find({
      user: req.user._id,
      revoked: false,
      expiresAt: { $gt: new Date() },
    })
      .select('+tokenHash')
      .sort({ lastUsedAt: -1, trustedAt: -1 });

    const safeDevices = devices.map((d) => ({
      id: d._id,
      deviceName: d.deviceName,
      browser: d.browser,
      os: d.os,
      deviceType: d.deviceType,
      trustedAt: d.trustedAt,
      lastUsedAt: d.lastUsedAt,
      expiresAt: d.expiresAt,
      isCurrentDevice: Boolean(
        currentHash && TrustedDevice.compareTokenHashes(d.tokenHash, currentHash)
      ),
    }));

    return res.status(200).json({
      success: true,
      data: { devices: safeDevices },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/users/trusted-devices/:id
 * Revokes a single trusted device for the authenticated customer.
 * Clears the cookie if the revoked device is the current browser.
 */
export const revokeTrustedDevice = async (req, res) => {
  try {
    if (req.user.role !== 'customer') {
      return res.status(403).json({
        success: false,
        message: 'Trusted devices are only available for customer accounts.',
      });
    }

    const device = await TrustedDevice.findOne({
      _id: req.params.id,
      user: req.user._id,
      revoked: false,
    }).select('+tokenHash');

    if (!device) {
      return res.status(404).json({
        success: false,
        message: 'Trusted device not found or already revoked.',
      });
    }

    const rawToken = getTrustedDeviceTokenFromRequest(req);
    const currentHash = rawToken ? TrustedDevice.hashToken(rawToken) : null;
    const isCurrent = Boolean(
      currentHash && TrustedDevice.compareTokenHashes(device.tokenHash, currentHash)
    );

    device.revoked = true;
    device.revokedAt = new Date();
    device.revokedReason = 'USER_REVOKED';
    await device.save();

    if (isCurrent) {
      clearTrustedDeviceCookie(req, res);
    }

    await ActivityLog.create({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'TRUSTED_DEVICE_REVOKED',
      category: 'AUTH',
      details: { deviceId: device._id, deviceName: device.deviceName, isCurrent },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: 'Trusted device removed. OTP will be required on next login from that device.',
      data: { clearedCurrentCookie: isCurrent },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * DELETE /api/users/trusted-devices
 * Revokes all trusted devices for the authenticated customer and clears current cookie.
 */
export const revokeAllTrustedDevices = async (req, res) => {
  try {
    if (req.user.role !== 'customer') {
      return res.status(403).json({
        success: false,
        message: 'Trusted devices are only available for customer accounts.',
      });
    }

    const count = await revokeAllTrustedDevicesForUser(req.user._id, 'USER_REVOKED_ALL');
    clearTrustedDeviceCookie(req, res);

    await ActivityLog.create({
      userId: req.user._id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'ALL_TRUSTED_DEVICES_REVOKED',
      category: 'AUTH',
      details: { revokedCount: count },
      ipAddress: req.ip || '127.0.0.1',
    });

    return res.status(200).json({
      success: true,
      message: `Removed ${count} trusted device(s). OTP will be required on your next login.`,
      data: { revokedCount: count },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};
