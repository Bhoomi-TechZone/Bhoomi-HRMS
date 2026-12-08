const mongoose = require('mongoose');

const payrollSchema = new mongoose.Schema({
  employee: {
    type: String,
    ref: 'User',
    required: true
  },
  employeeId: {
    type: String,
    required: true
  },
  salaryStructure: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SalaryStructure',
    required: false
  },
  payPeriod: {
    month: { type: Number, required: true, min: 1, max: 12 },
    year: { type: Number, required: true, min: 2020 }
  },
  workingDays: {
    total: { type: Number, required: true, default: 30 },
    present: { type: Number, required: true, default: 0 },
    halfDay: { type: Number, default: 0 },
    leave: { type: Number, default: 0 },
    weekoff: { type: Number, default: 0 },
    holiday: { type: Number, default: 0 },
    absent: { type: Number, default: 0 }
  },
  leaves: {
    paid: { type: Number, default: 0 },
    unpaid: { type: Number, default: 0 }
  },
  performance: {
    incompleteGoals: { type: Number, default: 0 },
    status: { type: String, enum: ['DRAFT', 'COMPLETED'], default: 'DRAFT' }
  },
  attendance: {
    lateCheckIns: { type: Number, default: 0 },
    present: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    unpaidDates: [
      {
        date: { type: String },
        unpaid: { type: Number, default: 0 }
      }
    ]
  },
  salaryDetails: {
    basicSalary: { type: Number, required: true },
    bonus: { type: Number, default: 0 },
    gratuity: { type: Number, default: 0 },
    allowances: {
      hra: { type: Number, default: 0 },
      da: { type: Number, default: 0 },
      conveyance: { type: Number, default: 0 },
      food: { type: Number, default: 0 },
      transport: { type: Number, default: 0 },
      medical: { type: Number, default: 0 },
      other: { type: Number, default: 0 }
    },
    deductions: {
      pf: { type: Number, default: 0 },
      esi: { type: Number, default: 0 },
      tax: { type: Number, default: 0 },
      loan: { type: Number, default: 0 },
      advance: { type: Number, default: 0 },
      other: { type: Number, default: 0 },
      lossOfPay: { type: Number, default: 0 },
      lateDeduction: { type: Number, default: 0 },
      halfDayDeduction: { type: Number, default: 0 },
      goalDeduction: { type: Number, default: 0 },
      penalty: { type: Number, default: 0 }
    },
    grossSalary: { type: Number },
    totalDeductions: { type: Number },
    netSalary: { type: Number }
  },
  customComponents: [
    {
      title: { type: String, required: true },
      type: { type: String, enum: ['addition', 'deduction', 'Addition', 'Deduction'], required: true },
      amount: { type: Number, required: true, default: 0 },
      remarks: { type: String, default: '' }
    }
  ],
  observationPeriod: {
    enabled: { type: Boolean, default: false },
    startDate: { type: String, default: '' },
    endDate: { type: String, default: '' },
    perDayAmount: { type: Number, default: 0 },
    days: { type: Number, default: 0 },
    paidDays: { type: Number, default: 0 },
    unpaidDays: { type: Number, default: 0 },
    lopAmount: { type: Number, default: 0 },
    restDays: { type: Number, default: 0 },
    restAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, default: 0 }
  },
  status: {
    type: String,
    enum: ['draft', 'approved', 'processed', 'paid'],
    default: 'draft'
  },
  processedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  processedAt: { type: Date },
  paidAt: { type: Date },
  paymentMethod: {
    type: String,
    enum: ['bank_transfer', 'cash', 'cheque'],
    default: 'bank_transfer'
  },
  remarks: { type: String },
  editHistory: [
    {
      editedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      },
      editedByName: { type: String, default: 'Admin' },
      editedAt: { type: Date, default: Date.now },
      action: { type: String, default: 'Edited Payroll' },
      changesSummary: { type: String },
      previousState: {
        grossSalary: Number,
        netSalary: Number,
        bonus: Number,
        penalty: Number,
        customComponents: Array
      },
      newState: {
        grossSalary: Number,
        netSalary: Number,
        bonus: Number,
        penalty: Number,
        customComponents: Array
      },
      customComponentsAdded: Array,
      customComponentsRemoved: Array,
      remarks: { type: String, default: '' }
    }
  ]
}, {
  timestamps: true
});

// Ensure unique payroll per employee per month/year
payrollSchema.index({ employee: 1, 'payPeriod.month': 1, 'payPeriod.year': 1 }, { unique: true });

// Pre-save hook to calculate salary
payrollSchema.pre('save', function (next) {
  const allowances = this.salaryDetails.allowances || {};
  const deductions = this.salaryDetails.deductions || {};

  const customAdditions = (this.customComponents || [])
    .filter(c => (c.type || '').toLowerCase() === 'addition')
    .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

  const observationTotal = (this.observationPeriod?.enabled && Number(this.observationPeriod?.totalAmount) > 0)
    ? Number(this.observationPeriod.totalAmount)
    : 0;

  const customDeductions = (this.customComponents || [])
    .filter(c => (c.type || '').toLowerCase() === 'deduction')
    .reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

  const totalDeductions =
    (deductions.pf || 0) +
    (deductions.esi || 0) +
    (deductions.tax || 0) +
    (deductions.loan || 0) +
    (deductions.advance || 0) +
    (deductions.other || 0) +
    (deductions.lossOfPay || 0) +
    (deductions.lateDeduction || 0) +
    (deductions.goalDeduction || 0) +
    (deductions.penalty || 0) +
    customDeductions;

  this.salaryDetails.totalDeductions = Number(totalDeductions.toFixed(2));

  // Compute base gross: basic + allowances
  const baseGross = (this.salaryDetails.basicSalary || 0) +
    (allowances.hra || 0) +
    (allowances.da || 0) +
    (allowances.conveyance || 0) +
    (allowances.food || 0) +
    (allowances.transport || 0) +
    (allowances.medical || 0) +
    (allowances.other || 0);

  const perDayBase = baseGross > 0 ? (baseGross / 30) : 0;
  const obsEnabled = Boolean(this.observationPeriod?.enabled);
  const obsDays = obsEnabled ? Math.max(0, Number(this.observationPeriod?.days) || 0) : 0;
  const obsPerDay = obsEnabled ? Math.max(0, Number(this.observationPeriod?.perDayAmount) || 0) : 0;

  // Non-LOP deductions (PF, ESI, Tax, Loan, Advance, Other, Late, Goal, Penalty, Custom Deductions)
  const nonLopDeductions =
    (deductions.pf || 0) +
    (deductions.esi || 0) +
    (deductions.tax || 0) +
    (deductions.loan || 0) +
    (deductions.advance || 0) +
    (deductions.other || 0) +
    (deductions.lateDeduction || 0) +
    (deductions.goalDeduction || 0) +
    (deductions.penalty || 0) +
    customDeductions;

  if (obsEnabled && obsDays > 0) {
    const unpaidDaysTotal = (this.workingDays?.absent || 0) + ((this.workingDays?.halfDay || 0) * 0.5);
    const totalEligibleDays = Math.min(30, this.workingDays?.total || 30);
    const paidDaysTotal = Math.max(0, totalEligibleDays - unpaidDaysTotal);

    const unpaidList = Array.isArray(this.attendance?.unpaidDates) ? this.attendance.unpaidDates : [];
    const obsStart = String(this.observationPeriod?.startDate || '');
    const obsEnd = String(this.observationPeriod?.endDate || '');

    let obsUnpaidDays = 0;
    if (obsStart && obsEnd && unpaidList.length > 0) {
      const rawObsUnpaid = unpaidList
        .filter(u => u && u.date && u.date >= obsStart && u.date <= obsEnd)
        .reduce((sum, u) => sum + (Number(u.unpaid) || 0), 0);
      obsUnpaidDays = Math.min(obsDays, Math.min(unpaidDaysTotal, Number(rawObsUnpaid.toFixed(2))));
    } else if (Number(this.observationPeriod?.unpaidDays) > 0) {
      obsUnpaidDays = Math.min(obsDays, Math.min(unpaidDaysTotal, Number(this.observationPeriod.unpaidDays)));
    } else if (paidDaysTotal < obsDays) {
      obsUnpaidDays = Number((obsDays - paidDaysTotal).toFixed(2));
    }

    const restUnpaidDays = Math.max(0, Number((unpaidDaysTotal - obsUnpaidDays).toFixed(2)));
    const obsPaidDays = Math.max(0, Number((obsDays - obsUnpaidDays).toFixed(2)));
    const restTotalDays = Math.max(0, Number((totalEligibleDays - obsDays).toFixed(2)));
    const restPaidDays = Math.max(0, Number((restTotalDays - restUnpaidDays).toFixed(2)));

    const obsSalary = Number((obsPaidDays * obsPerDay).toFixed(2));
    const restSalary = Number((restPaidDays * perDayBase).toFixed(2));
    const earnedWithObs = Number((obsSalary + restSalary).toFixed(2));

    const obsLop = Number((obsUnpaidDays * obsPerDay).toFixed(2));
    const restLop = Number((restUnpaidDays * perDayBase).toFixed(2));
    const splitLopTotal = Number((obsLop + restLop).toFixed(2));

    this.observationPeriod.paidDays = obsPaidDays;
    this.observationPeriod.unpaidDays = obsUnpaidDays;
    this.observationPeriod.lopAmount = obsLop;
    this.observationPeriod.restDays = restPaidDays;
    this.observationPeriod.restAmount = restSalary;
    this.observationPeriod.totalAmount = obsSalary;
    this.salaryDetails.deductions.lossOfPay = splitLopTotal;
    this.salaryDetails.totalDeductions = Number((splitLopTotal + nonLopDeductions).toFixed(2));

    const monthlyObsDaysCap = Math.min(30, obsDays);
    const monthlyRestDays = Math.max(0, 30 - monthlyObsDaysCap);
    this.salaryDetails.grossSalary = Number((monthlyObsDaysCap * obsPerDay + monthlyRestDays * perDayBase + customAdditions).toFixed(2));
    const net = earnedWithObs + (this.salaryDetails.bonus || 0) + customAdditions - nonLopDeductions;
    this.salaryDetails.netSalary = Number(Math.max(0, net).toFixed(2));
  } else {
    // Preserve grossSalary if set with additions, otherwise default to baseGross + customAdditions
    if (this.salaryDetails.grossSalary === undefined || this.salaryDetails.grossSalary === baseGross) {
      this.salaryDetails.grossSalary = Number((baseGross + customAdditions).toFixed(2));
    }

    // Net salary = baseGross + bonus + customAdditions - totalDeductions
    const net = baseGross + (this.salaryDetails.bonus || 0) + customAdditions - totalDeductions;
    this.salaryDetails.netSalary = Number(Math.max(0, net).toFixed(2));
  }

  next();
});

module.exports = mongoose.model('Payroll', payrollSchema);
