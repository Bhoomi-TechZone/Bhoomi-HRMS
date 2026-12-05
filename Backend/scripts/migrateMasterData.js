require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const MasterData = require('../models/MasterData');

async function migrateMasterData() {
  try {
    console.log('🔄 Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB\n');

    // Get unique departments from existing employees
    console.log('📊 Extracting unique departments from employees...');
    const departments = await User.distinct('department', { 
      department: { $exists: true, $ne: null, $ne: '' }
    });
    console.log(`Found ${departments.length} unique departments`);

    // Get unique designations from existing employees
    console.log('📊 Extracting unique designations from employees...');
    const designations = await User.distinct('designation', { 
      designation: { $exists: true, $ne: null, $ne: '' }
    });
    console.log(`Found ${designations.length} unique designations\n`);

    let deptAdded = 0;
    let deptSkipped = 0;
    let desigAdded = 0;
    let desigSkipped = 0;

    // Migrate departments
    console.log('🏢 Migrating departments...');
    for (const dept of departments) {
      const trimmed = dept.trim();
      if (!trimmed) continue;

      const existing = await MasterData.findOne({
        type: 'department',
        value: { $regex: new RegExp(`^${trimmed}$`, 'i') }
      });

      if (!existing) {
        await MasterData.create({
          type: 'department',
          value: trimmed,
          isActive: true
        });
        console.log(`  ✅ Added: ${trimmed}`);
        deptAdded++;
      } else {
        console.log(`  ⏭️  Skipped (exists): ${trimmed}`);
        deptSkipped++;
      }
    }

    console.log(`\n📋 Department Summary:`);
    console.log(`  - Added: ${deptAdded}`);
    console.log(`  - Skipped: ${deptSkipped}\n`);

    // Migrate designations
    console.log('👔 Migrating designations...');
    for (const desig of designations) {
      const trimmed = desig.trim();
      if (!trimmed) continue;

      const existing = await MasterData.findOne({
        type: 'designation',
        value: { $regex: new RegExp(`^${trimmed}$`, 'i') }
      });

      if (!existing) {
        await MasterData.create({
          type: 'designation',
          value: trimmed,
          isActive: true
        });
        console.log(`  ✅ Added: ${trimmed}`);
        desigAdded++;
      } else {
        console.log(`  ⏭️  Skipped (exists): ${trimmed}`);
        desigSkipped++;
      }
    }

    console.log(`\n📋 Designation Summary:`);
    console.log(`  - Added: ${desigAdded}`);
    console.log(`  - Skipped: ${desigSkipped}\n`);

    console.log('✨ Migration completed successfully!');
    console.log('\n📊 Final Stats:');
    console.log(`  - Total Departments: ${await MasterData.countDocuments({ type: 'department', isActive: true })}`);
    console.log(`  - Total Designations: ${await MasterData.countDocuments({ type: 'designation', isActive: true })}`);

  } catch (error) {
    console.error('❌ Migration failed:', error);
    throw error;
  } finally {
    await mongoose.connection.close();
    console.log('\n🔌 Database connection closed');
  }
}

// Run migration
migrateMasterData()
  .then(() => {
    console.log('\n✅ Migration script completed');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Migration script failed:', error);
    process.exit(1);
  });
