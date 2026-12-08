const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const Attendance = require('../models/Attendance');
const Leave = require('../models/Leave');
const Payroll = require('../models/Payroll');
const Holiday = require('../models/Holiday');
const Goal = require('../models/Goal');
const Broadcast = require('../models/Broadcast');
const Project = require('../models/Project');
const TaskRequest = require('../models/TaskRequest');
const Lead = require('../models/Lead');
const User = require('../models/User');

router.use(auth);

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function getRoleMeta(user) {
  const roleName = user?.role?.name || (typeof user?.role === 'string' ? user.role : 'Employee');
  const lower = String(roleName).toLowerCase();
  const perms = Array.isArray(user?.role?.permissions) ? user.role.permissions : [];
  const isPrivileged =
    ['admin', 'superadmin', 'super admin', 'hr', 'hr manager', 'director', 'founder'].some((k) => lower.includes(k)) ||
    perms.includes('payroll:view') ||
    perms.includes('employees:view');
  const isSales = lower.includes('sales') || lower.includes('bd') || perms.includes('leads:view');
  return { roleName, lower, isPrivileged, isSales };
}

function formatInr(val) {
  const num = Number(val || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatTime(dateVal) {
  if (!dateVal) return '—';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatDate(dateVal) {
  if (!dateVal) return '—';
  const d = new Date(dateVal);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function getDateBounds() {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
  return { now, startOfDay, endOfDay, startOfMonth, endOfMonth };
}

async function gatherPersonalContext(user) {
  const { now, startOfDay, endOfDay, startOfMonth, endOfMonth } = getDateBounds();
  const userId = user._id;

  const [
    todayAttendance,
    monthAttendance,
    recentLeaves,
    latestPayroll,
    upcomingHolidays,
    activeGoals,
    latestAnnouncements,
    assignedProjects,
    myTasks
  ] = await Promise.all([
    Attendance.findOne({ employee: userId, date: { $gte: startOfDay, $lte: endOfDay } }).lean(),
    Attendance.find({ employee: userId, date: { $gte: startOfMonth, $lte: endOfMonth } }).lean(),
    Leave.find({ employee: userId }).sort({ createdAt: -1 }).limit(10).lean(),
    Payroll.findOne({ employee: String(userId) })
      .sort({ 'payPeriod.year': -1, 'payPeriod.month': -1 })
      .lean(),
    Holiday.find({ date: { $gte: startOfDay } }).sort({ date: 1 }).limit(5).lean(),
    Goal.find({ employee: userId }).sort({ createdAt: -1 }).limit(8).lean().catch(() => []),
    Broadcast.find({
      isActive: true,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gte: now } }]
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean()
      .catch(() => []),
    Project.find({ assignedEmployees: userId, status: { $ne: 'canceled' } })
      .sort({ updatedAt: -1 })
      .limit(8)
      .lean()
      .catch(() => []),
    TaskRequest.find({ $or: [{ requestTo: userId }, { requestedBy: userId }] })
      .sort({ createdAt: -1 })
      .limit(8)
      .lean()
      .catch(() => [])
  ]);

  const monthStats = monthAttendance.reduce(
    (acc, rec) => {
      const st = (rec.status || '').toLowerCase();
      if (st === 'absent') acc.absent += 1;
      else if (st === 'half-day') acc.halfDay += 1;
      else if (st === 'late-checkin') {
        acc.present += 1;
        acc.late += 1;
      } else if (['present', 'checked-in', 'early-checkin', 'not-checkout'].includes(st) || rec.loginTime) {
        acc.present += 1;
      }
      acc.totalHours += Number(rec.workingHours || 0);
      return acc;
    },
    { present: 0, absent: 0, halfDay: 0, late: 0, totalHours: 0 }
  );

  const leaveSummary = recentLeaves.reduce(
    (acc, lv) => {
      const st = (lv.status || 'pending').toLowerCase();
      if (acc[st] !== undefined) acc[st] += 1;
      return acc;
    },
    { pending: 0, approved: 0, rejected: 0 }
  );

  return {
    now,
    monthLabel: `${MONTHS[now.getMonth()]} ${now.getFullYear()}`,
    todayAttendance,
    monthStats,
    recentLeaves,
    leaveSummary,
    latestPayroll,
    upcomingHolidays,
    activeGoals,
    latestAnnouncements,
    assignedProjects,
    myTasks
  };
}

async function gatherOrgContext(roleMeta) {
  if (!roleMeta.isPrivileged && !roleMeta.isSales) return null;
  const { startOfDay, endOfDay } = getDateBounds();
  const results = {};

  if (roleMeta.isPrivileged) {
    const [activeEmployees, checkedInToday, pendingLeaves] = await Promise.all([
      User.countDocuments({ isActive: true }),
      Attendance.countDocuments({
        date: { $gte: startOfDay, $lte: endOfDay },
        status: { $in: ['present', 'checked-in', 'late-checkin', 'early-checkin', 'half-day'] }
      }),
      Leave.countDocuments({ status: 'pending' })
    ]);
    results.activeEmployees = activeEmployees;
    results.checkedInToday = checkedInToday;
    results.pendingLeaves = pendingLeaves;
  }

  if (roleMeta.isPrivileged || roleMeta.isSales) {
    results.totalLeads = await Lead.countDocuments({}).catch(() => 0);
  }

  return results;
}

function detectIntent(text) {
  const q = text.toLowerCase();
  if (/announcement|broadcast|notice|circular|update/.test(q)) return 'announcements';
  if (/assignment|assigment|assigned|project|task request/.test(q)) return 'assignments';
  if (/attendance|check.?in|check.?out|punch|break|present|absent|working hours|late/.test(q)) return 'attendance';
  if (/leave|holiday|off|vacation|casual|sick|half.?day/.test(q)) {
    return /holiday|festival|calendar/.test(q) ? 'holidays' : 'leaves';
  }
  if (/salary|payslip|payroll|pay slip|earning|deduction|lop|ctc|observation/.test(q)) return 'payroll';
  if (/goal|review|target/.test(q)) return 'goals';
  if (/team|employee|headcount|staff|org|pending approval|lead|pipeline/.test(q)) return 'team';
  if (/help|what can you|capabilit|hello|hi\b|hey\b/.test(q)) return 'greeting';
  return 'general';
}

function buildDeterministicReply({ message, deepThink, attachments, user, roleMeta, personal, org }) {
  const intent = detectIntent(message);
  const firstName = (user?.name || 'there').split(' ')[0];
  const lines = [];
  const metrics = [];

  if (intent === 'attendance') {
    const t = personal.todayAttendance;
    const ms = personal.monthStats;
    lines.push(`Here is your attendance snapshot for **${personal.monthLabel}**:`);
    if (t) {
      const breakMins = (t.breaks || []).reduce((s, b) => s + Number(b.duration || 0), 0);
      lines.push(
        `• **Today:** Checked in at **${formatTime(t.loginTime)}**` +
          (t.logoutTime ? `, checked out at **${formatTime(t.logoutTime)}**` : ' (currently active)') +
          ` — Status: **${t.status || 'checked-in'}**` +
          (breakMins ? ` • Break: ${Math.round(breakMins)}m` : '')
      );
    } else {
      lines.push(`• **Today:** No check-in recorded yet.`);
    }
    lines.push(
      `• **This Month:** ${ms.present} present, ${ms.halfDay} half-day, ${ms.absent} absent, ${ms.late} late check-in(s).`
    );
    if (deepThink) {
      lines.push(
        `• **Deep Insight:** Total logged working time this month is **${ms.totalHours.toFixed(1)} hrs**` +
          (ms.present > 0 ? ` (avg **${(ms.totalHours / ms.present).toFixed(1)} hrs/present day**).` : '.')
      );
    }
    metrics.push(
      { label: 'Present', value: String(ms.present) },
      { label: 'Late', value: String(ms.late) },
      { label: 'Absent', value: String(ms.absent) }
    );
  } else if (intent === 'leaves') {
    const ls = personal.leaveSummary;
    lines.push(`Here is your leave summary, ${firstName}:`);
    lines.push(`• **Requests:** ${ls.approved} approved, ${ls.pending} pending, ${ls.rejected} rejected (from recent history).`);
    if (personal.recentLeaves.length > 0) {
      const latest = personal.recentLeaves[0];
      lines.push(
        `• **Latest Request:** ${latest.leaveCategory} (${latest.durationType}) from **${formatDate(latest.startDate)}** to **${formatDate(latest.endDate)}** — **${String(latest.status || 'pending').toUpperCase()}**.`
      );
    }
    if (deepThink && personal.upcomingHolidays.length > 0) {
      const nextH = personal.upcomingHolidays[0];
      lines.push(`• **Upcoming Holiday Tip:** **${nextH.name}** falls on **${formatDate(nextH.date)}**.`);
    }
    metrics.push(
      { label: 'Approved', value: String(ls.approved) },
      { label: 'Pending', value: String(ls.pending) },
      { label: 'Rejected', value: String(ls.rejected) }
    );
  } else if (intent === 'announcements') {
    const items = personal.latestAnnouncements || [];
    if (items.length === 0) {
      lines.push(`There are no active announcements at the moment.`);
    } else {
      lines.push(`Latest company announcement(s):`);
      items.slice(0, 4).forEach((item) => {
        const snippet = String(item.message || '').replace(/\s+/g, ' ').slice(0, 110);
        const ellipsis = String(item.message || '').length > 110 ? '…' : '';
        lines.push(`• **${item.title}** (${formatDate(item.createdAt)}): ${snippet}${ellipsis}`);
      });
      metrics.push({ label: 'Active Notices', value: String(items.length) });
    }
  } else if (intent === 'assignments') {
    const projects = personal.assignedProjects || [];
    const tasks = personal.myTasks || [];
    if (projects.length === 0 && tasks.length === 0) {
      lines.push(`You currently have no active project assignments or tasks linked to your account.`);
    } else {
      lines.push(`Your current assignments:`);
      projects.slice(0, 4).forEach((proj) => {
        lines.push(
          `• **Project:** **${proj.name}** — ${proj.status || 'active'}` +
            (proj.deadline ? ` (Due ${formatDate(proj.deadline)})` : '')
        );
      });
      tasks.slice(0, 3).forEach((task) => {
        lines.push(
          `• **Task:** **${task.taskTitle}** (${task.priority || 'Low'}) — ${task.status || 'Pending'}`
        );
      });
      metrics.push(
        { label: 'Projects', value: String(projects.length) },
        { label: 'Tasks', value: String(tasks.length) }
      );
    }
  } else if (intent === 'holidays') {
    if (personal.upcomingHolidays.length === 0) {
      lines.push(`No upcoming holidays are currently scheduled in the calendar.`);
    } else {
      lines.push(`Upcoming company holidays:`);
      personal.upcomingHolidays.forEach((h) => {
        lines.push(`• **${h.name}** — ${formatDate(h.date)}${h.isOptional ? ' (Optional)' : ''}`);
      });
    }
  } else if (intent === 'payroll') {
    const p = personal.latestPayroll;
    if (!p) {
      lines.push(`No generated payslip was found for your account yet.`);
    } else {
      const period = `${MONTHS[(p.payPeriod?.month || 1) - 1]} ${p.payPeriod?.year || ''}`;
      const sd = p.salaryDetails || {};
      lines.push(`Your latest payslip is for **${period}** (${String(p.status || 'draft').toUpperCase()}):`);
      lines.push(`• **Gross Earnings:** ${formatInr(sd.grossSalary)} • **Deductions:** ${formatInr(sd.totalDeductions)}`);
      lines.push(`• **Net Pay:** **${formatInr(sd.netSalary)}**`);
      if (p.observationPeriod?.enabled) {
        lines.push(
          `• **Observation Period:** ${p.observationPeriod.paidDays || p.observationPeriod.days || 0}d @ ${formatInr(p.observationPeriod.perDayAmount)}/day`
        );
      }
      if (deepThink) {
        lines.push(
          `• **Attendance Split:** ${p.workingDays?.present || 0} present, ${p.workingDays?.halfDay || 0} half-day, ${p.leaves?.unpaid || 0} unpaid/LOP day(s).`
        );
      }
      metrics.push(
        { label: 'Gross', value: formatInr(sd.grossSalary) },
        { label: 'Deductions', value: formatInr(sd.totalDeductions) },
        { label: 'Net Pay', value: formatInr(sd.netSalary) }
      );
    }
  } else if (intent === 'goals') {
    const goals = personal.activeGoals || [];
    if (goals.length === 0) {
      lines.push(`You don't have any logged goal entries yet.`);
    } else {
      const approved = goals.filter((g) => g.reviewRequest?.status === 'Approved').length;
      const pending = goals.filter((g) => g.reviewRequest?.requested && g.reviewRequest?.status === 'Pending').length;
      lines.push(`You have **${goals.length}** recent goal record(s): **${approved}** approved, **${pending}** awaiting review.`);
      goals.slice(0, deepThink ? 5 : 3).forEach((g) => {
        const title = g.projectName || g.projects?.[0]?.projectName || 'General Goal';
        const st = g.reviewRequest?.status || 'Active';
        lines.push(`• **${title}** (${formatDate(g.createdAt)}) — ${st}`);
      });
    }
  } else if (intent === 'team') {
    if (!org) {
      lines.push(
        `Team & organization metrics are restricted to HR/Admin roles. I can help you check your own attendance, leaves, payslips, goals, or upcoming holidays!`
      );
    } else {
      lines.push(`Live organization overview for today:`);
      if (typeof org.activeEmployees === 'number') {
        lines.push(`• **Workforce:** ${org.checkedInToday} / ${org.activeEmployees} active employees checked in today.`);
        lines.push(`• **Pending Leave Approvals:** ${org.pendingLeaves} awaiting review.`);
        metrics.push(
          { label: 'Checked In', value: `${org.checkedInToday}/${org.activeEmployees}` },
          { label: 'Pending Leaves', value: String(org.pendingLeaves) }
        );
      }
      if (typeof org.totalLeads === 'number') {
        lines.push(`• **CRM Leads:** ${org.totalLeads} total leads tracked.`);
      }
    }
  } else {
    lines.push(
      `Hi **${firstName}**! I'm **Bhoomi AI**, your workspace assistant (${roleMeta.roleName}).`
    );
    lines.push(
      `Ask me about **today's check-in & monthly attendance**, **leave requests**, **latest payslip**, **upcoming holidays**, or **goals**.`
    );
    if (attachments?.length) {
      lines.push(`I also noted **${attachments.length}** attached file(s): ${attachments.map((a) => a.name).join(', ')}.`);
    }
    if (deepThink) {
      lines.push(
        `**Snapshot (${personal.monthLabel}):** ${personal.monthStats.present} present day(s), ${personal.leaveSummary.pending} pending leave(s)` +
          (personal.latestPayroll ? `, latest net pay ${formatInr(personal.latestPayroll.salaryDetails?.netSalary)}.` : '.')
      );
    }
  }

  return { reply: lines.join('\n'), metrics };
}

async function tryExternalSynthesis({ message, deepThink, attachments, user, roleMeta, personal, org, fallback }) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  if (!geminiKey && !openAiKey) return null;

  const contextBlock = {
    user: { name: user.name, role: roleMeta.roleName },
    month: personal.monthLabel,
    attendanceToday: personal.todayAttendance
      ? {
          status: personal.todayAttendance.status,
          loginTime: formatTime(personal.todayAttendance.loginTime),
          logoutTime: formatTime(personal.todayAttendance.logoutTime),
          workingHours: personal.todayAttendance.workingHours
        }
      : null,
    monthAttendance: personal.monthStats,
    leaves: personal.leaveSummary,
    latestPayroll: personal.latestPayroll
      ? {
          period: `${MONTHS[(personal.latestPayroll.payPeriod?.month || 1) - 1]} ${personal.latestPayroll.payPeriod?.year}`,
          gross: personal.latestPayroll.salaryDetails?.grossSalary,
          deductions: personal.latestPayroll.salaryDetails?.totalDeductions,
          net: personal.latestPayroll.salaryDetails?.netSalary,
          status: personal.latestPayroll.status
        }
      : null,
    upcomingHolidays: (personal.upcomingHolidays || []).map((h) => ({ name: h.name, date: formatDate(h.date) })),
    latestAnnouncements: (personal.latestAnnouncements || []).map((a) => ({ title: a.title, date: formatDate(a.createdAt), message: a.message })),
    myAssignments: {
      projects: (personal.assignedProjects || []).map((p) => ({ name: p.name, status: p.status, deadline: formatDate(p.deadline) })),
      tasks: (personal.myTasks || []).map((t) => ({ title: t.taskTitle, status: t.status, priority: t.priority }))
    },
    orgSummary: org,
    attachments: (attachments || []).map((a) => ({ name: a.name, type: a.type, preview: a.textPreview?.slice(0, 1200) }))
  };

  const systemPrompt =
    `You are Bhoomi AI, a concise, Apple-grade helpful HRMS assistant inside Bhoomi HRMS. ` +
    `Use ONLY the provided verified JSON context to answer questions accurately. Do not invent figures. ` +
    `${deepThink ? 'Provide a thorough structured breakdown with actionable insights.' : 'Keep the response crisp, scannable, and under 120 words.'}`;

  const userPrompt = `Verified Workspace Context:\n${JSON.stringify(contextBlock)}\n\nUser Question: ${message}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    if (openAiKey) {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiKey}`
        },
        body: JSON.stringify({
          model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
          temperature: 0.3,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        }),
        signal: controller.signal
      });
      if (res.ok) {
        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content) return { ...fallback, reply: content, provider: 'openai' };
      }
    }

    if (geminiKey) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }]
          }),
          signal: controller.signal
        }
      );
      if (res.ok) {
        const data = await res.json();
        const content = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (content) return { ...fallback, reply: content, provider: 'gemini' };
      }
    }
  } catch {
    // Gracefully fall back to live deterministic HRMS answer
  } finally {
    clearTimeout(timeout);
  }
  return null;
}

router.get('/suggestions', (req, res) => {
  const suggestions = [
    { label: 'My Attendance', prompt: 'Show my attendance for today and this month' },
    { label: 'Latest Announcements', prompt: 'Show the latest company announcements' },
    { label: 'Payslip', prompt: 'Show my latest payslip summary' },
    { label: 'Leave Balance', prompt: 'What is my leave request status?' },
    { label: 'Holidays', prompt: 'What are the upcoming company holidays?' }
  ];

  res.json({ suggestions });
});

router.post('/chat', async (req, res) => {
  try {
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const deepThink = Boolean(req.body?.deepThink);
    const attachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 4) : [];

    if (!rawMessage && attachments.length === 0) {
      return res.status(400).json({ message: 'Please enter a message or attach a file.' });
    }

    const message = rawMessage || `Summarize attached file(s): ${attachments.map((a) => a.name).join(', ')}`;
    const roleMeta = getRoleMeta(req.user);

    const [personal, org] = await Promise.all([
      gatherPersonalContext(req.user),
      gatherOrgContext(roleMeta)
    ]);

    const deterministic = buildDeterministicReply({
      message,
      deepThink,
      attachments,
      user: req.user,
      roleMeta,
      personal,
      org
    });

    const aiEnhanced = await tryExternalSynthesis({
      message,
      deepThink,
      attachments,
      user: req.user,
      roleMeta,
      personal,
      org,
      fallback: deterministic
    });

    const result = aiEnhanced || deterministic;

    res.json({
      reply: result.reply,
      metrics: result.metrics || [],
      deepThink,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Assistant chat error:', error);
    res.status(500).json({ message: 'Unable to process your request right now.' });
  }
});

module.exports = router;
