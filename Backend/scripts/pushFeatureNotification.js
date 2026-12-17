/**
 * One-Time Feature Update Notification Dispatcher
 *
 * Pushes a feature update alert to all active employees' Notifications panel
 * exactly ONCE per `featureKey`. Re-running the script with the same `featureKey`
 * detects the existing dispatch record in `FeatureNotificationLog` and exits
 * safely without creating duplicate notifications.
 *
 * Default feature payload (Attendance Info `(i)` Guide Button):
 *   node scripts/pushFeatureNotification.js
 *
 * Dry run (preview recipients and check whether already sent without writing):
 *   node scripts/pushFeatureNotification.js --dry-run
 *
 * Reuse for any future feature update:
 *   node scripts/pushFeatureNotification.js \
 *     --key="feature-key-v1" \
 *     --type="Attendance" \
 *     --title="Feature Title" \
 *     --message="Short explanation shown in the user's notifications panel." \
 *     --link="/attendance/records/overview?guide=1"
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const mongoose = require('mongoose');
const User = require('../models/User');
const Notification = require('../models/Notification');
const FeatureNotificationLog = require('../models/FeatureNotificationLog');

const DEFAULT_FEATURE_NOTIFICATION = {
  featureKey: 'attendance-info-guide-v1',
  type: 'Attendance',
  title: 'New: Attendance Rules & Break Guide (i)',
  message:
    'Click the (i) info button on the Attendance page to view transparent rules for Present, Half-day, and Absent marking, live shift break limits, unused break credits, and exceeded break deductions.',
  link: '/attendance/records/overview?guide=1',
};

const parseCliArgs = (argv = []) => {
  const parsed = { dryRun: false };
  for (const arg of argv) {
    if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg.startsWith('--key=')) {
      parsed.featureKey = arg.slice('--key='.length).trim();
    } else if (arg.startsWith('--title=')) {
      parsed.title = arg.slice('--title='.length).trim();
    } else if (arg.startsWith('--message=')) {
      parsed.message = arg.slice('--message='.length).trim();
    } else if (arg.startsWith('--type=')) {
      parsed.type = arg.slice('--type='.length).trim();
    } else if (arg.startsWith('--link=')) {
      parsed.link = arg.slice('--link='.length).trim();
    }
  }
  return parsed;
};

/**
 * Push a feature update notification once across all active users.
 * Strictly idempotent by `featureKey`.
 */
async function pushFeatureNotification(options = {}) {
  const featureKey = (options.featureKey || DEFAULT_FEATURE_NOTIFICATION.featureKey).trim();
  const title = (options.title || DEFAULT_FEATURE_NOTIFICATION.title).trim();
  const message = (options.message || DEFAULT_FEATURE_NOTIFICATION.message).trim();
  const type = (options.type || DEFAULT_FEATURE_NOTIFICATION.type).trim();
  const link = (options.link !== undefined ? options.link : DEFAULT_FEATURE_NOTIFICATION.link).trim();
  const dryRun = Boolean(options.dryRun);

  if (!featureKey || !title || !message) {
    throw new Error('featureKey, title, and message are required.');
  }

  const existingLog = await FeatureNotificationLog.findOne({ featureKey }).lean();
  if (existingLog) {
    return {
      alreadySent: true,
      featureKey,
      sentCount: 0,
      previousSentCount: existingLog.sentCount || existingLog.dispatchedUserIds?.length || 0,
      executedAt: existingLog.executedAt,
      dryRun,
    };
  }

  const activeUsers = await User.find({ isActive: true }).select('_id firstName lastName email').lean();
  if (activeUsers.length === 0) {
    return {
      alreadySent: false,
      featureKey,
      sentCount: 0,
      recipientCount: 0,
      dryRun,
    };
  }

  if (dryRun) {
    return {
      alreadySent: false,
      featureKey,
      sentCount: 0,
      recipientCount: activeUsers.length,
      title,
      message,
      type,
      link,
      dryRun: true,
    };
  }

  const now = new Date();
  const userIds = activeUsers.map((u) => u._id);

  // Guard against a pre-existing identical notification if a partial write happened earlier
  const alreadyNotified = await Notification.find({
    user: { $in: userIds },
    title,
    message,
    type,
  })
    .select('user')
    .lean();
  const alreadyNotifiedSet = new Set(alreadyNotified.map((n) => String(n.user)));

  const docsToInsert = activeUsers
    .filter((u) => !alreadyNotifiedSet.has(String(u._id)))
    .map((u) => ({
      user: u._id,
      title,
      message,
      type,
      link,
      isRead: false,
      createdAt: now,
    }));

  if (docsToInsert.length > 0) {
    await Notification.insertMany(docsToInsert, { ordered: false });
  }

  await FeatureNotificationLog.create({
    featureKey,
    title,
    message,
    type,
    link,
    dispatchedUserIds: userIds,
    sentCount: docsToInsert.length,
    executedAt: now,
  });

  return {
    alreadySent: false,
    featureKey,
    sentCount: docsToInsert.length,
    recipientCount: activeUsers.length,
    executedAt: now,
    dryRun: false,
  };
}

async function runCli() {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('❌ MONGODB_URI is not configured in Backend/.env');
    process.exit(1);
  }

  try {
    console.log('🔄 Connecting to MongoDB...');
    await mongoose.connect(uri);
    console.log('✅ Connected to MongoDB');

    const result = await pushFeatureNotification(cliOptions);

    if (result.alreadySent) {
      console.log(
        `ℹ️  Feature notification "${result.featureKey}" was already sent on ${new Date(result.executedAt).toLocaleString()} (${result.previousSentCount} user(s)). Skipping duplicate send.`
      );
    } else if (result.dryRun) {
      console.log(`🧪 [DRY RUN] Ready to send "${result.featureKey}" to ${result.recipientCount} active user(s):`);
      console.log(`   Title  : ${result.title}`);
      console.log(`   Type   : ${result.type}`);
      console.log(`   Link   : ${result.link}`);
      console.log(`   Message: ${result.message}`);
    } else {
      console.log(
        `🎉 Feature notification "${result.featureKey}" pushed to ${result.sentCount} active user(s) (single-time dispatch recorded).`
      );
    }
  } catch (error) {
    console.error('❌ Failed to push feature notification:', error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

if (require.main === module) {
  runCli();
}

module.exports = {
  DEFAULT_FEATURE_NOTIFICATION,
  parseCliArgs,
  pushFeatureNotification,
};
