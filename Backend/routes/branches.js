const express = require('express');
const router = express.Router();
const Branch = require('../models/Branch');
const auth = require('../middleware/auth');

const isAdminOnly = (req, res, next) => {
  const roleName = String(
    (req.user?.role && req.user.role.name) || req.user?.roleName || (typeof req.user?.role === 'string' ? req.user.role : '')
  ).toLowerCase().trim();
  if (roleName === 'admin' || roleName === 'super admin' || roleName === 'superadmin' || Boolean(req.user?.isAdmin)) {
    return next();
  }
  return res.status(403).json({ message: 'Access denied. Admin only.' });
};

/**
 * Parse YYYY-MM-DD (or DD-MM-YYYY / ISO date) without local timezone day-shift.
 */
function parseEstablishmentDateParts(rawDate) {
  if (!rawDate) return null;
  const str = String(rawDate).trim();

  const ymdMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10);
    const day = parseInt(ymdMatch[3], 10);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return {
        date: d,
        dd: String(day).padStart(2, '0'),
        mm: String(month).padStart(2, '0'),
        yyyy: String(year).padStart(4, '0'),
      };
    }
    return null;
  }

  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return {
        date: d,
        dd: String(day).padStart(2, '0'),
        mm: String(month).padStart(2, '0'),
        yyyy: String(year).padStart(4, '0'),
      };
    }
    return null;
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    date: parsed,
    dd: String(parsed.getUTCDate()).padStart(2, '0'),
    mm: String(parsed.getUTCMonth() + 1).padStart(2, '0'),
    yyyy: String(parsed.getUTCFullYear()).padStart(4, '0'),
  };
}

function buildBranchCodePrefix(city, dateParts) {
  const letters = String(city || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  const cityPrefix = letters.slice(0, 3).padEnd(3, 'X');
  return `${cityPrefix}${dateParts.dd}${dateParts.mm}${dateParts.yyyy}`;
}

async function generateNextBranchCode(city, rawDate, excludeBranchId = null) {
  const dateParts = parseEstablishmentDateParts(rawDate);
  if (!dateParts) {
    throw new Error('Invalid Date of Establishment');
  }
  const letters = String(city || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (letters.length < 3) {
    throw new Error('City name must contain at least 3 alphabetic letters to generate branch code');
  }

  const prefix = buildBranchCodePrefix(city, dateParts);
  const query = {
    branchCode: { $regex: new RegExp(`^${prefix}\\d+$`, 'i') },
  };
  if (excludeBranchId) {
    query._id = { $ne: excludeBranchId };
  }

  const existing = await Branch.find(query).select('branchCode').lean();
  let maxSerial = 0;
  for (const b of existing) {
    const code = String(b.branchCode || '').toUpperCase();
    const suffix = code.slice(prefix.length);
    const num = parseInt(suffix, 10);
    if (!Number.isNaN(num) && num > maxSerial) {
      maxSerial = num;
    }
  }

  const nextSerial = maxSerial + 1;
  const branchCode = `${prefix}${String(nextSerial).padStart(3, '0')}`;
  return {
    branchCode,
    serialNumber: nextSerial,
    dateOfEstablishment: dateParts.date,
  };
}

// GET /api/branches - List all branches (authenticated users for employee dropdowns & filters)
router.get('/', auth, async (req, res) => {
  try {
    const branches = await Branch.find()
      .populate('createdBy', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .lean();
    res.json(branches);
  } catch (error) {
    console.error('Error fetching branches:', error);
    res.status(500).json({ message: 'Failed to load branches', error: error.message });
  }
});

// GET /api/branches/preview-code - Preview next auto-generated branch code for city + establishment date
router.get('/preview-code', auth, isAdminOnly, async (req, res) => {
  try {
    const { city, dateOfEstablishment, excludeId } = req.query;
    if (!city || !dateOfEstablishment) {
      return res.json({ branchCode: '', serialNumber: null });
    }
    const letters = String(city).replace(/[^a-zA-Z]/g, '');
    if (letters.length < 3) {
      return res.json({ branchCode: '', serialNumber: null });
    }
    const dateParts = parseEstablishmentDateParts(dateOfEstablishment);
    if (!dateParts) {
      return res.json({ branchCode: '', serialNumber: null });
    }
    const generated = await generateNextBranchCode(city, dateOfEstablishment, excludeId || null);
    res.json({
      branchCode: generated.branchCode,
      serialNumber: generated.serialNumber,
    });
  } catch (error) {
    console.error('Error previewing branch code:', error);
    res.status(400).json({ message: error.message || 'Unable to preview branch code' });
  }
});

function validateBranchPayload(fields) {
  const {
    branchName,
    gstNumber,
    panNumber,
    country,
    state,
    city,
    phone,
    alternatePhone,
    companyAddress,
    pincode,
    dateOfEstablishment,
  } = fields;

  if (!branchName || String(branchName).trim().length < 2) {
    return { error: 'Branch Name is required (minimum 2 characters)' };
  }
  const normalizedCountry = String(country || '').trim();
  if (!normalizedCountry) {
    return { error: 'Country is required' };
  }
  if (!state || !String(state).trim()) {
    return { error: 'State is required' };
  }
  if (!city || String(city).replace(/[^a-zA-Z]/g, '').length < 3) {
    return { error: 'City is required (minimum 3 alphabetic letters)' };
  }

  const isIndia = normalizedCountry.toLowerCase() === 'india';
  const phoneDigits = String(phone || '').replace(/\D/g, '');
  const validPhone = isIndia
    ? (phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('0')) || (phoneDigits.length === 12 && phoneDigits.startsWith('91')))
    : (phoneDigits.length >= 7 && phoneDigits.length <= 15);
  if (!validPhone) {
    return { error: isIndia ? 'Please enter a valid 10-digit Indian Phone number' : 'Please enter a valid Phone number (7–15 digits)' };
  }

  const altStr = String(alternatePhone || '').trim();
  if (altStr) {
    const altDigits = altStr.replace(/\D/g, '');
    const validAlt = isIndia
      ? (altDigits.length === 10 || (altDigits.length === 11 && altDigits.startsWith('0')) || (altDigits.length === 12 && altDigits.startsWith('91')))
      : (altDigits.length >= 7 && altDigits.length <= 15);
    if (!validAlt) {
      return { error: 'Please enter a valid Alternate phone number' };
    }
    if (altDigits === phoneDigits) {
      return { error: 'Alternate phone number must be different from primary Phone' };
    }
  }

  if (!companyAddress || String(companyAddress).trim().length < 10) {
    return { error: 'Company Address is required (minimum 10 characters)' };
  }

  const trimmedPincode = String(pincode || '').trim();
  if (!trimmedPincode) {
    return { error: 'Pincode is required' };
  }
  if (isIndia && !/^[1-9][0-9]{5}$/.test(trimmedPincode)) {
    return { error: 'Please enter a valid 6-digit Indian pincode' };
  }

  const estParts = parseEstablishmentDateParts(dateOfEstablishment);
  if (!estParts) {
    return { error: 'Invalid Date of Establishment' };
  }
  if (estParts.date.getTime() > Date.now()) {
    return { error: 'Date of Establishment cannot be in the future' };
  }

  const normalizedGst = String(gstNumber || '').trim().toUpperCase();
  const normalizedPan = String(panNumber || '').trim().toUpperCase();
  if (normalizedGst && isIndia && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(normalizedGst)) {
    return { error: 'Invalid GST format (expected 15-character GSTIN, e.g. 09AABCU9603R1ZM)' };
  }
  if (normalizedPan && isIndia && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(normalizedPan)) {
    return { error: 'Invalid PAN format (expected 10-character PAN, e.g. AABCU9603R)' };
  }

  return {
    error: null,
    normalized: {
      branchName: String(branchName).trim(),
      gstNumber: normalizedGst,
      panNumber: normalizedPan,
      country: normalizedCountry,
      state: String(state).trim(),
      city: String(city).trim(),
      phone: String(phone).trim(),
      alternatePhone: altStr,
      companyAddress: String(companyAddress).trim(),
      pincode: trimmedPincode,
      dateOfEstablishment: estParts.date,
    }
  };
}

// POST /api/branches - Create new branch with auto-generated branchCode (Admin only)
router.post('/', auth, isAdminOnly, async (req, res) => {
  try {
    const { error: validationError, normalized } = validateBranchPayload(req.body);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    let created = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { branchCode, serialNumber, dateOfEstablishment: parsedDate } = await generateNextBranchCode(
        normalized.city,
        req.body.dateOfEstablishment
      );
      try {
        const doc = new Branch({
          ...normalized,
          branchCode,
          serialNumber,
          dateOfEstablishment: parsedDate,
          createdBy: req.user?._id || req.user?.userId || null,
          updatedBy: req.user?._id || req.user?.userId || null,
        });
        created = await doc.save();
        break;
      } catch (saveErr) {
        if (saveErr && saveErr.code === 11000 && attempt < 2) {
          continue;
        }
        throw saveErr;
      }
    }

    const populated = await Branch.findById(created._id)
      .populate('createdBy', 'firstName lastName email')
      .lean();
    res.status(201).json(populated || created);
  } catch (error) {
    console.error('Error creating branch:', error);
    const status = error.message && (error.message.includes('Invalid') || error.message.includes('City name')) ? 400 : 500;
    res.status(status).json({ message: error.message || 'Failed to create branch' });
  }
});

// PUT /api/branches/:id - Update branch (Admin only)
router.put('/:id', auth, isAdminOnly, async (req, res) => {
  try {
    const branch = await Branch.findById(req.params.id);
    if (!branch) {
      return res.status(404).json({ message: 'Branch not found' });
    }

    const mergedPayload = {
      branchName: req.body.branchName !== undefined ? req.body.branchName : branch.branchName,
      gstNumber: req.body.gstNumber !== undefined ? req.body.gstNumber : branch.gstNumber,
      panNumber: req.body.panNumber !== undefined ? req.body.panNumber : branch.panNumber,
      country: req.body.country !== undefined ? req.body.country : branch.country,
      state: req.body.state !== undefined ? req.body.state : branch.state,
      city: req.body.city !== undefined ? req.body.city : branch.city,
      phone: req.body.phone !== undefined ? req.body.phone : branch.phone,
      alternatePhone: req.body.alternatePhone !== undefined ? req.body.alternatePhone : branch.alternatePhone,
      companyAddress: req.body.companyAddress !== undefined ? req.body.companyAddress : branch.companyAddress,
      pincode: req.body.pincode !== undefined ? req.body.pincode : branch.pincode,
      dateOfEstablishment: req.body.dateOfEstablishment !== undefined
        ? req.body.dateOfEstablishment
        : branch.dateOfEstablishment,
    };

    const { error: validationError, normalized } = validateBranchPayload(mergedPayload);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    Object.assign(branch, normalized);
    branch.updatedBy = req.user?._id || req.user?.userId || null;

    if (req.body.regenerateCode === true || req.body.regenerateCode === 'true') {
      const generated = await generateNextBranchCode(
        branch.city,
        branch.dateOfEstablishment.toISOString().slice(0, 10),
        branch._id
      );
      branch.branchCode = generated.branchCode;
      branch.serialNumber = generated.serialNumber;
    }

    await branch.save();
    const populated = await Branch.findById(branch._id)
      .populate('createdBy', 'firstName lastName email')
      .lean();
    res.json(populated || branch);
  } catch (error) {
    console.error('Error updating branch:', error);
    const status = error.message && (error.message.includes('Invalid') || error.message.includes('City name')) ? 400 : 500;
    res.status(status).json({ message: error.message || 'Failed to update branch' });
  }
});

// PUT /api/branches/:id/geofence - Configure latitude, longitude, and check-in radius (Admin only)
router.put('/:id/geofence', auth, isAdminOnly, async (req, res) => {
  try {
    const branch = await Branch.findById(req.params.id);
    if (!branch) {
      return res.status(404).json({ message: 'Branch not found' });
    }

    const { latitude, longitude, radiusMeters } = req.body;
    const isClearing =
      (latitude === '' || latitude === null || latitude === undefined) &&
      (longitude === '' || longitude === null || longitude === undefined);

    if (isClearing) {
      branch.latitude = null;
      branch.longitude = null;
      if (radiusMeters !== undefined && radiusMeters !== '' && radiusMeters !== null) {
        const parsedRadius = Number(radiusMeters);
        if (!Number.isFinite(parsedRadius) || parsedRadius < 10 || parsedRadius > 50000) {
          return res.status(400).json({ message: 'Radius must be between 10 and 50,000 meters.' });
        }
        branch.radiusMeters = Math.round(parsedRadius);
      }
      branch.updatedBy = req.user?._id || req.user?.userId || null;
      await branch.save();
      return res.json(branch);
    }

    const parsedLat = Number(latitude);
    const parsedLng = Number(longitude);
    const parsedRadius = radiusMeters === '' || radiusMeters === null || radiusMeters === undefined
      ? (branch.radiusMeters || 40)
      : Number(radiusMeters);

    if (latitude === '' || latitude === null || latitude === undefined || !Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      return res.status(400).json({ message: 'Latitude must be a valid number between -90 and 90.' });
    }
    if (longitude === '' || longitude === null || longitude === undefined || !Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      return res.status(400).json({ message: 'Longitude must be a valid number between -180 and 180.' });
    }
    if (!Number.isFinite(parsedRadius) || parsedRadius < 10 || parsedRadius > 50000) {
      return res.status(400).json({ message: 'Check-in radius must be between 10 and 50,000 meters.' });
    }

    branch.latitude = parsedLat;
    branch.longitude = parsedLng;
    branch.radiusMeters = Math.round(parsedRadius);
    branch.updatedBy = req.user?._id || req.user?.userId || null;

    await branch.save();
    const populated = await Branch.findById(branch._id)
      .populate('createdBy', 'firstName lastName email')
      .lean();
    res.json(populated || branch);
  } catch (error) {
    console.error('Error updating branch geofence:', error);
    res.status(500).json({ message: error.message || 'Failed to save branch configuration' });
  }
});

// DELETE /api/branches/:id - Delete branch (Admin only)
router.delete('/:id', auth, isAdminOnly, async (req, res) => {
  try {
    const branch = await Branch.findByIdAndDelete(req.params.id);
    if (!branch) {
      return res.status(404).json({ message: 'Branch not found' });
    }
    res.json({ message: 'Branch deleted successfully' });
  } catch (error) {
    console.error('Error deleting branch:', error);
    res.status(500).json({ message: 'Failed to delete branch', error: error.message });
  }
});

router._helpers = {
  parseEstablishmentDateParts,
  buildBranchCodePrefix,
  generateNextBranchCode,
};

module.exports = router;
