const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const AgentStatus = require('../models/AgentStatus');

const AGENT_UPDATES_DIR = path.join(__dirname, '../uploads/agent-updates');
const AGENT_DOWNLOADS_DIR = path.join(__dirname, '../downloads');
const LATEST_YML_PATH = path.join(AGENT_UPDATES_DIR, 'latest.yml');

const normalizeVersion = (v) => String(v || '').trim().replace(/^v/i, '');

const compareSemver = (a, b) => {
  const pa = normalizeVersion(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const readLatestYmlMetadata = () => {
  try {
    if (!fs.existsSync(LATEST_YML_PATH)) return null;
    const raw = fs.readFileSync(LATEST_YML_PATH, 'utf8');
    const versionMatch = raw.match(/^\s*version:\s*['"]?([0-9]+(?:\.[0-9]+)*(?:-[0-9A-Za-z.-]+)?)['"]?/m);
    const pathMatch = raw.match(/^\s*path:\s*['"]?([^\r\n'"]+)['"]?/m);
    if (!versionMatch) return null;
    return {
      version: versionMatch[1].trim(),
      setupFilename: pathMatch ? path.basename(pathMatch[1].trim()) : null,
    };
  } catch (err) {
    console.warn('[Agent Version] Failed reading latest.yml:', err.message);
    return null;
  }
};

const extractVersionFromFilename = (filename) => {
  const m = String(filename || '').match(/(?:^|[^0-9])(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)\.(?:exe|zip)$/i);
  return m ? m[1] : null;
};

const scanDirForInstallers = (dirPath) => {
  try {
    if (!fs.existsSync(dirPath)) return [];
    const files = fs.readdirSync(dirPath);
    const results = [];
    for (const file of files) {
      if (!/\.(exe|zip)$/i.test(file)) continue;
      const version = extractVersionFromFilename(file);
      if (!version) continue;
      results.push({
        version,
        filename: file,
        ext: path.extname(file).toLowerCase(),
        fullPath: path.join(dirPath, file),
      });
    }
    results.sort((a, b) => compareSemver(a.version, b.version));
    return results;
  } catch (err) {
    console.warn(`[Agent Version] Failed scanning ${dirPath}:`, err.message);
    return [];
  }
};

let lastSyncedDownloadsVersion = null;

const syncDownloadsWithUpdates = (
  updatesDir = AGENT_UPDATES_DIR,
  downloadsDir = AGENT_DOWNLOADS_DIR
) => {
  try {
    const updateInstallers = scanDirForInstallers(updatesDir).filter((item) => item.ext === '.exe');
    if (updateInstallers.length === 0) return { synced: false, reason: 'no-update-exe' };

    const latestUpdate = updateInstallers[updateInstallers.length - 1];
    if (lastSyncedDownloadsVersion === latestUpdate.version && updatesDir === AGENT_UPDATES_DIR) {
      return { synced: false, reason: 'already-synced', version: latestUpdate.version };
    }

    const downloadInstallers = scanDirForInstallers(downloadsDir);
    const topDownloadVersion = downloadInstallers.length > 0
      ? downloadInstallers[downloadInstallers.length - 1].version
      : null;

    if (topDownloadVersion && compareSemver(latestUpdate.version, topDownloadVersion) <= 0) {
      if (updatesDir === AGENT_UPDATES_DIR) lastSyncedDownloadsVersion = latestUpdate.version;
      return { synced: false, reason: 'up-to-date', version: topDownloadVersion };
    }

    fs.mkdirSync(downloadsDir, { recursive: true });
    const targetExeName = `Bhoomi-HRMS-Agent-${latestUpdate.version}.exe`;
    const targetExePath = path.join(downloadsDir, targetExeName);

    fs.copyFileSync(latestUpdate.fullPath, targetExePath);

    const removedFiles = [];
    for (const oldItem of downloadInstallers) {
      if (compareSemver(oldItem.version, latestUpdate.version) < 0) {
        try {
          if (fs.existsSync(oldItem.fullPath)) {
            fs.unlinkSync(oldItem.fullPath);
            removedFiles.push(oldItem.filename);
          }
        } catch (unlinkErr) {
          console.warn(`[Agent Sync] Could not remove old installer ${oldItem.filename}:`, unlinkErr.message);
        }
      }
    }

    if (updatesDir === AGENT_UPDATES_DIR) lastSyncedDownloadsVersion = latestUpdate.version;
    console.log(`[Agent Sync] Synced v${latestUpdate.version} to downloads (removed: ${removedFiles.join(', ') || 'none'})`);
    return { synced: true, version: latestUpdate.version, copied: targetExeName, removedFiles };
  } catch (err) {
    console.warn('[Agent Sync] Failed syncing downloads from agent-updates:', err.message);
    return { synced: false, reason: 'error', error: err.message };
  }
};

const getLatestAgentInfo = () => {
  syncDownloadsWithUpdates();

  const candidates = [];

  const downloadInstallers = scanDirForInstallers(AGENT_DOWNLOADS_DIR);
  if (downloadInstallers.length > 0) {
    const topDownload = downloadInstallers[downloadInstallers.length - 1];
    candidates.push({
      version: topDownload.version,
      setupFilename: topDownload.ext === '.exe' ? topDownload.filename : null,
      source: 'downloads',
      priority: 3,
    });
  }

  const updateInstallers = scanDirForInstallers(AGENT_UPDATES_DIR);
  if (updateInstallers.length > 0) {
    const topUpdate = updateInstallers[updateInstallers.length - 1];
    candidates.push({
      version: topUpdate.version,
      setupFilename: topUpdate.ext === '.exe' ? topUpdate.filename : null,
      source: 'agent-updates',
      priority: 2,
    });
  }

  const ymlMeta = readLatestYmlMetadata();
  if (ymlMeta?.version) {
    candidates.push({
      version: ymlMeta.version,
      setupFilename: ymlMeta.setupFilename,
      source: 'latest.yml',
      priority: 1,
    });
  }

  if (process.env.AGENT_LATEST_VERSION) {
    candidates.push({
      version: String(process.env.AGENT_LATEST_VERSION).trim(),
      setupFilename: null,
      source: 'env',
      priority: 0,
    });
  }

  if (candidates.length === 0) {
    return { version: null, setupFilename: null, source: null };
  }

  // Pick highest semver across all sources; tie-break by priority (downloads > agent-updates > latest.yml > env)
  candidates.sort((a, b) => {
    const cmp = compareSemver(a.version, b.version);
    if (cmp !== 0) return cmp;
    return a.priority - b.priority;
  });

  const winner = candidates[candidates.length - 1];
  return {
    version: winner.version,
    setupFilename: winner.setupFilename,
    source: winner.source,
  };
};

const getLatestVersion = () => getLatestAgentInfo().version;

const AdmZip = require('adm-zip');

// @route   GET /api/agent/download
// @desc    Download the desktop agent installer (packaged as .zip to bypass browser warning block)
router.get('/download', (req, res) => {
  const latestInfo = getLatestAgentInfo();
  const latestVersion = latestInfo.version;
  const rawRequested = req.query.version ? String(req.query.version).trim() : latestVersion;
  const version = rawRequested && /^[0-9A-Za-z._-]+$/.test(rawRequested) ? rawRequested : latestVersion;

  if (!version) {
    return res.status(404).json({ message: 'Agent installer executable not found' });
  }

  const resolveInstallerForVersion = (targetVersion) => {
    if (!targetVersion) return null;

    const downloadMatches = scanDirForInstallers(AGENT_DOWNLOADS_DIR).filter(
      (item) => compareSemver(item.version, targetVersion) === 0
    );
    const downloadExe =
      downloadMatches.find((m) => m.ext === '.exe' && /^Bhoomi-HRMS-Agent-/i.test(m.filename)) ||
      downloadMatches.find((m) => m.ext === '.exe');
    const downloadZip =
      downloadMatches.find((m) => m.ext === '.zip' && /^Bhoomi-HRMS-Agent-/i.test(m.filename)) ||
      downloadMatches.find((m) => m.ext === '.zip');

    if (downloadExe || downloadZip) {
      const zipFilename = downloadZip ? downloadZip.filename : `Bhoomi-HRMS-Agent-${targetVersion}.zip`;
      return {
        exeFilePath: downloadExe ? downloadExe.fullPath : null,
        zipFilePath: downloadZip ? downloadZip.fullPath : path.join(AGENT_DOWNLOADS_DIR, zipFilename),
        zipFilename,
      };
    }

    const updateMatches = scanDirForInstallers(AGENT_UPDATES_DIR).filter(
      (item) => compareSemver(item.version, targetVersion) === 0 && item.ext === '.exe'
    );
    const setupCandidates = [
      targetVersion === latestVersion && latestInfo.setupFilename ? latestInfo.setupFilename : null,
      `Bhoomi HRMS Agent Setup ${targetVersion}.exe`,
      updateMatches[0]?.filename || null,
    ].filter(Boolean);

    for (const candidate of setupCandidates) {
      const candidateExe = path.join(AGENT_UPDATES_DIR, candidate);
      if (fs.existsSync(candidateExe)) {
        const zipFilename = `Bhoomi-HRMS-Agent-${targetVersion}.zip`;
        return {
          exeFilePath: candidateExe,
          zipFilePath: path.join(AGENT_DOWNLOADS_DIR, zipFilename),
          zipFilename,
        };
      }
    }
    return null;
  };

  const format = req.query.format;

  // Helper to serve zipped exe file dynamically
  const sendZippedFile = (targetExePath, targetZipPath, targetZipName) => {
    if (format === 'exe') {
      if (targetExePath && fs.existsSync(targetExePath)) {
        return res.download(targetExePath, path.basename(targetExePath));
      }
      if (targetZipPath && fs.existsSync(targetZipPath)) {
        return res.download(targetZipPath, path.basename(targetZipPath));
      }
      return res.status(404).json({ message: 'Agent installer executable not found' });
    }

    try {
      if (targetZipPath && fs.existsSync(targetZipPath)) {
        return res.download(targetZipPath, targetZipName);
      }

      if (!targetExePath || !fs.existsSync(targetExePath)) {
        return res.status(404).json({ message: 'Agent installer executable not found' });
      }

      fs.mkdirSync(path.dirname(targetZipPath), { recursive: true });
      console.log(`[Agent Download] Zipping ${targetExePath} dynamically...`);
      const zip = new AdmZip();
      zip.addLocalFile(targetExePath);
      zip.writeZip(targetZipPath);

      return res.download(targetZipPath, targetZipName);
    } catch (err) {
      console.error('[Agent Download] Zipping failed:', err.message);
      if (targetExePath && fs.existsSync(targetExePath)) {
        return res.download(targetExePath, path.basename(targetExePath));
      }
      return res.status(500).json({ message: 'Failed to prepare agent download' });
    }
  };

  const resolved = resolveInstallerForVersion(version) || resolveInstallerForVersion(latestVersion);
  if (resolved) {
    return sendZippedFile(resolved.exeFilePath, resolved.zipFilePath, resolved.zipFilename);
  }
  return res.status(404).json({ message: 'Agent installer executable not found' });
});

// @route   GET /api/agent/latest-version
// @desc    Get the latest version of the desktop agent and its download URL
router.get('/latest-version', (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  const host = req.get('host');
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const downloadUrl = `${protocol}://${host}/api/agent/download`;
  const latestInfo = getLatestAgentInfo();
  if (!latestInfo.version) {
    return res.status(404).json({
      message: 'Agent version metadata not found',
      version: null,
      source: null,
      downloadUrl: null
    });
  }

  res.json({
    version: latestInfo.version,
    source: latestInfo.source,
    downloadUrl
  });
});

const findAgentStatusByEmployeeId = async (rawEmployeeId) => {
  const cleanId = String(rawEmployeeId || '').trim();
  if (!cleanId) return null;
  let doc = await AgentStatus.findOne({ employeeId: cleanId });
  if (!doc) {
    const escaped = cleanId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    doc = await AgentStatus.findOne({ employeeId: new RegExp(`^${escaped}$`, 'i') });
  }
  return doc;
};

// @route   POST /api/agent/heartbeat
// @desc    Receive periodic heartbeat from desktop agent
router.post('/heartbeat', async (req, res) => {
  try {
    const employeeId = String(req.body.employeeId || '').trim();
    const version = normalizeVersion(req.body.version);

    if (!employeeId || !version) {
      return res.status(400).json({ message: 'employeeId and version are required' });
    }

    const existing = await findAgentStatusByEmployeeId(employeeId);
    const filterKey = existing ? existing.employeeId : employeeId;

    const status = await AgentStatus.findOneAndUpdate(
      { employeeId: filterKey },
      {
        version,
        lastSeen: new Date(),
        isOnline: true
      },
      { upsert: true, new: true }
    );

    res.json({ success: true, status });
  } catch (err) {
    console.error('[Heartbeat Error]:', err.message);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// @route   GET /api/agent/status
// @desc    Get the current user's agent status
router.get('/status', auth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const employeeId = req.user.employeeId;

    if (!employeeId) {
      return res.status(400).json({ message: 'Employee ID not found for current user' });
    }

    const latestVersion = getLatestVersion();
    const status = await findAgentStatusByEmployeeId(employeeId);

    if (!status) {
      return res.json({
        installed: false,
        online: false,
        version: null,
        latestVersion,
        updateAvailable: false,
        lastSeen: null
      });
    }

    const online = Boolean(
      status.isOnline &&
      status.lastSeen &&
      (Date.now() - new Date(status.lastSeen).getTime()) < 2 * 60 * 1000
    );

    const reportedVersion = normalizeVersion(status.version);
    const hasReportedVersion = Boolean(reportedVersion);

    res.json({
      installed: hasReportedVersion,
      online,
      version: reportedVersion || null,
      latestVersion,
      updateAvailable: Boolean(
        latestVersion &&
        hasReportedVersion &&
        compareSemver(reportedVersion, latestVersion) < 0
      ),
      lastSeen: status.lastSeen
    });
  } catch (err) {
    console.error('[Agent Status Error]:', err.message);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ==========================================
// ACCESS POLICY AGENT ENDPOINTS
// ==========================================

const AccessPolicy = require('../models/AccessPolicy');
const EmployeePolicyAssignment = require('../models/EmployeePolicyAssignment');
const PolicyViolation = require('../models/PolicyViolation');

// @route   GET /api/agent/policy/version
// @desc    Lightweight check for employee's assigned policy version
router.get('/policy/version', auth, async (req, res) => {
  try {
    const employeeUser = req.user;
    const assignment = await EmployeePolicyAssignment.findOne({ employee: employeeUser._id })
      .populate('policy', 'version status');

    if (!assignment || !assignment.policy || assignment.policy.status !== 'active') {
      return res.json({
        hasPolicy: false,
        policyId: null,
        version: 0,
        status: 'none'
      });
    }

    res.json({
      hasPolicy: true,
      policyId: assignment.policy._id,
      version: assignment.policy.version,
      status: assignment.policy.status
    });
  } catch (err) {
    console.error('[Agent Policy Version Error]:', err.message);
    res.status(500).json({ message: 'Failed to retrieve policy version' });
  }
});

// @route   GET /api/agent/policy
// @desc    Get full assigned access policy for the authenticated employee
router.get('/policy', auth, async (req, res) => {
  try {
    const employeeUser = req.user;
    const assignment = await EmployeePolicyAssignment.findOne({ employee: employeeUser._id })
      .populate('policy');

    if (!assignment || !assignment.policy || assignment.policy.status !== 'active') {
      return res.json({
        hasPolicy: false,
        policyId: null,
        version: 0,
        status: 'none',
        blockedWebsites: [],
        blockedApplications: []
      });
    }

    const policy = assignment.policy;

    // Return normalized format per requirement #9
    res.json({
      hasPolicy: true,
      policyId: policy._id,
      version: policy.version,
      status: policy.status,
      blockedWebsites: policy.blockedWebsites.map(w => w.domain),
      blockedApplications: policy.blockedApplications.map(a => ({
        name: a.name,
        executable: a.executable
      }))
    });
  } catch (err) {
    console.error('[Agent Policy Error]:', err.message);
    res.status(500).json({ message: 'Failed to retrieve policy' });
  }
});

// @route   POST /api/agent/policy-violations
// @desc    Ingest policy violation events from agent / windows service
router.post('/policy-violations', auth, async (req, res) => {
  try {
    const employeeUser = req.user;
    const { violations = [], deviceId } = req.body;

    const violationList = Array.isArray(violations) ? violations : [req.body];
    const createdViolations = [];

    // Resolve employee active policy
    const assignment = await EmployeePolicyAssignment.findOne({ employee: employeeUser._id })
      .populate('policy', '_id version');

    const policyId = assignment?.policy?._id;
    const currentVersion = assignment?.policy?.version || 1;

    for (const v of violationList) {
      if (!v.target || !v.type) continue;

      const violationDoc = new PolicyViolation({
        employee: employeeUser._id,
        device: deviceId || v.deviceId || 'unknown-device',
        policy: v.policyId || policyId,
        policyVersion: v.policyVersion || currentVersion,
        type: v.type.toUpperCase() === 'APPLICATION' ? 'APPLICATION' : 'WEBSITE',
        target: v.target.trim(),
        action: v.action || 'BLOCKED',
        timestamp: v.timestamp ? new Date(v.timestamp) : new Date(),
        metadata: v.metadata || {}
      });

      await violationDoc.save();
      createdViolations.push(violationDoc);
    }

    res.json({ success: true, count: createdViolations.length });
  } catch (err) {
    console.error('[Agent Policy Violations Error]:', err.message);
    res.status(500).json({ message: 'Failed to record policy violations' });
  }
});

// @route   POST /api/agent/enforcement-status
// @desc    Report detailed Windows Service enforcement health and capability
router.post('/enforcement-status', auth, async (req, res) => {
  try {
    const employeeId = req.user.employeeId;
    const {
      version,
      agentVersion,
      policyId,
      policyVersion,
      enforcementVersion,
      enforcementStatus,
      appEnforcementStatus,
      webEnforcementStatus,
      lastEnforcementError,
      windowsVersion,
      windowsBuild,
      windowsEdition,
      appControlSupported,
      webControlSupported,
      limitationReason
    } = req.body;

    const updateFields = {
      lastSeen: new Date(),
      lastEnforcementCheckAt: new Date()
    };

    const reportedVer = normalizeVersion(version || agentVersion);
    if (reportedVer) updateFields.version = reportedVer;

    if (policyId) updateFields.activePolicyId = policyId;
    if (policyVersion !== undefined) updateFields.policyVersion = policyVersion;
    if (enforcementVersion !== undefined) updateFields.enforcementVersion = enforcementVersion;
    if (enforcementStatus) updateFields.enforcementStatus = enforcementStatus;
    if (appEnforcementStatus) updateFields.appEnforcementStatus = appEnforcementStatus;
    if (webEnforcementStatus) updateFields.webEnforcementStatus = webEnforcementStatus;
    if (lastEnforcementError !== undefined) updateFields.lastEnforcementError = lastEnforcementError;
    if (windowsVersion !== undefined) updateFields.windowsVersion = windowsVersion;
    if (windowsBuild !== undefined) updateFields.windowsBuild = windowsBuild;
    if (windowsEdition !== undefined) updateFields.windowsEdition = windowsEdition;
    if (appControlSupported !== undefined) updateFields.appControlSupported = appControlSupported;
    if (webControlSupported !== undefined) updateFields.webControlSupported = webControlSupported;
    if (limitationReason !== undefined) updateFields.limitationReason = limitationReason;

    const status = await AgentStatus.findOneAndUpdate(
      { employeeId },
      { $set: updateFields },
      { upsert: true, new: true }
    );

    res.json({ success: true, status });
  } catch (err) {
    console.error('[Agent Enforcement Status Error]:', err.message);
    res.status(500).json({ message: 'Failed to record enforcement status' });
  }
});

router.getLatestAgentInfo = getLatestAgentInfo;
router.getLatestVersion = getLatestVersion;
router.syncDownloadsWithUpdates = syncDownloadsWithUpdates;

module.exports = router;
