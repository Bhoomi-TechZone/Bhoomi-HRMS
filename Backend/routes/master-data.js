const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const MasterData = require('../models/MasterData');
const User = require('../models/User');

// Helper to check if user is admin
const isAdmin = (user) => {
  const roleName = (user?.role?.name || user?.role || '').toString().toLowerCase().trim();
  return ['admin', 'super admin', 'superadmin', 'director'].includes(roleName);
};

// Get all departments
router.get('/departments', auth, async (req, res) => {
  try {
    const departments = await MasterData.find({ 
      type: 'department',
      isActive: true 
    })
    .select('value')
    .sort({ value: 1 })
    .lean();

    // Also get unique departments from existing employees (for backward compatibility)
    const User = require('../models/User');
    const existingDepts = await User.distinct('department', { 
      department: { $exists: true, $ne: null, $ne: '' }
    });

    // Merge both lists and remove duplicates
    const allDepts = [...new Set([
      ...departments.map(d => d.value),
      ...existingDepts.filter(d => d && d.trim())
    ])].sort();

    res.json(allDepts);
  } catch (error) {
    console.error('Error fetching departments:', error);
    res.status(500).json({ message: 'Error fetching departments', error: error.message });
  }
});

// Get all designations
router.get('/designations', auth, async (req, res) => {
  try {
    const designations = await MasterData.find({ 
      type: 'designation',
      isActive: true 
    })
    .select('value')
    .sort({ value: 1 })
    .lean();

    // Also get unique designations from existing employees (for backward compatibility)
    const User = require('../models/User');
    const existingDesigs = await User.distinct('designation', { 
      designation: { $exists: true, $ne: null, $ne: '' }
    });

    // Merge both lists and remove duplicates
    const allDesigs = [...new Set([
      ...designations.map(d => d.value),
      ...existingDesigs.filter(d => d && d.trim())
    ])].sort();

    res.json(allDesigs);
  } catch (error) {
    console.error('Error fetching designations:', error);
    res.status(500).json({ message: 'Error fetching designations', error: error.message });
  }
});

// Add new department (Admin only)
router.post('/departments', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can add new departments' 
      });
    }

    const { value } = req.body;
    
    if (!value || !value.trim()) {
      return res.status(400).json({ message: 'Department name is required' });
    }

    const trimmedValue = value.trim();

    // Check if already exists (case-insensitive)
    const existing = await MasterData.findOne({ 
      type: 'department',
      value: { $regex: new RegExp(`^${trimmedValue}$`, 'i') }
    });

    if (existing) {
      return res.status(400).json({ 
        message: 'Department already exists',
        value: existing.value 
      });
    }

    const department = await MasterData.create({
      type: 'department',
      value: trimmedValue,
      createdBy: req.user._id
    });

    res.status(201).json({ 
      message: 'Department added successfully',
      value: department.value 
    });
  } catch (error) {
    console.error('Error adding department:', error);
    res.status(500).json({ message: 'Error adding department', error: error.message });
  }
});

// Add new designation (Admin only)
router.post('/designations', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can add new designations' 
      });
    }

    const { value } = req.body;
    
    if (!value || !value.trim()) {
      return res.status(400).json({ message: 'Designation name is required' });
    }

    const trimmedValue = value.trim();

    // Check if already exists (case-insensitive)
    const existing = await MasterData.findOne({ 
      type: 'designation',
      value: { $regex: new RegExp(`^${trimmedValue}$`, 'i') }
    });

    if (existing) {
      return res.status(400).json({ 
        message: 'Designation already exists',
        value: existing.value 
      });
    }

    const designation = await MasterData.create({
      type: 'designation',
      value: trimmedValue,
      createdBy: req.user._id
    });

    res.status(201).json({ 
      message: 'Designation added successfully',
      value: designation.value 
    });
  } catch (error) {
    console.error('Error adding designation:', error);
    res.status(500).json({ message: 'Error adding designation', error: error.message });
  }
});

// Update department (Admin only)
router.put('/departments/:id', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can update departments' 
      });
    }

    const { value, isActive } = req.body;
    
    const updateData = { updatedBy: req.user._id };
    if (value) updateData.value = value.trim();
    if (typeof isActive === 'boolean') updateData.isActive = isActive;

    const department = await MasterData.findOneAndUpdate(
      { _id: req.params.id, type: 'department' },
      updateData,
      { new: true }
    );

    if (!department) {
      return res.status(404).json({ message: 'Department not found' });
    }

    res.json({ 
      message: 'Department updated successfully',
      value: department.value 
    });
  } catch (error) {
    console.error('Error updating department:', error);
    res.status(500).json({ message: 'Error updating department', error: error.message });
  }
});

// Update designation (Admin only)
router.put('/designations/:id', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can update designations' 
      });
    }

    const { value, isActive } = req.body;
    
    const updateData = { updatedBy: req.user._id };
    if (value) updateData.value = value.trim();
    if (typeof isActive === 'boolean') updateData.isActive = isActive;

    const designation = await MasterData.findOneAndUpdate(
      { _id: req.params.id, type: 'designation' },
      updateData,
      { new: true }
    );

    if (!designation) {
      return res.status(404).json({ message: 'Designation not found' });
    }

    res.json({ 
      message: 'Designation updated successfully',
      value: designation.value 
    });
  } catch (error) {
    console.error('Error updating designation:', error);
    res.status(500).json({ message: 'Error updating designation', error: error.message });
  }
});

// Delete/Deactivate department (Admin only)
router.delete('/departments/:id', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can delete departments' 
      });
    }

    // Soft delete - just mark as inactive
    const department = await MasterData.findOneAndUpdate(
      { _id: req.params.id, type: 'department' },
      { isActive: false, updatedBy: req.user._id },
      { new: true }
    );

    if (!department) {
      return res.status(404).json({ message: 'Department not found' });
    }

    res.json({ message: 'Department deactivated successfully' });
  } catch (error) {
    console.error('Error deleting department:', error);
    res.status(500).json({ message: 'Error deleting department', error: error.message });
  }
});

// Delete/Deactivate designation (Admin only)
router.delete('/designations/:id', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('role');
    
    if (!isAdmin(user)) {
      return res.status(403).json({ 
        message: 'Access denied: Only administrators can delete designations' 
      });
    }

    // Soft delete - just mark as inactive
    const designation = await MasterData.findOneAndUpdate(
      { _id: req.params.id, type: 'designation' },
      { isActive: false, updatedBy: req.user._id },
      { new: true }
    );

    if (!designation) {
      return res.status(404).json({ message: 'Designation not found' });
    }

    res.json({ message: 'Designation deactivated successfully' });
  } catch (error) {
    console.error('Error deleting designation:', error);
    res.status(500).json({ message: 'Error deleting designation', error: error.message });
  }
});

module.exports = router;
