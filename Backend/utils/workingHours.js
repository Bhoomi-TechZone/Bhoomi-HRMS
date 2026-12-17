/**
 * Dynamic working-hour and attendance threshold calculations tied to Global Break Limit.
 * Standard corporate shift (e.g. 9 hours = 540 mins) minus totalBreakLimit gives the
 * required net working duration to mark an employee 'present' instead of 'half-day'.
 *
 * Examples (for a 9-hour shift):
 * - totalBreakLimit = 60 min -> required working hours = 8h 00m (8.00 hrs)
 * - totalBreakLimit = 45 min -> required working hours = 8h 15m (8.25 hrs)
 * - totalBreakLimit = 30 min -> required working hours = 8h 30m (8.50 hrs)
 * - totalBreakLimit = 0  min -> required working hours = 9h 00m (9.00 hrs)
 */

const parseClockString = (timeStr) => {
  try {
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!match) return null;

    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10) || 0;
    const period = match[3] ? match[3].toUpperCase() : null;

    if (period === 'PM' && hours !== 12) hours += 12;
    else if (period === 'AM' && hours === 12) hours = 0;

    return { hours, minutes };
  } catch (_) {
    return null;
  }
};

const getRequiredWorkingInfo = ({
  totalBreakLimit = 60,
  shiftStartTime = null,
  shiftEndTime = null,
  shiftConfig = null,
} = {}) => {
  const parsedLimit = Number(totalBreakLimit);
  const breakLimitMins = Number.isFinite(parsedLimit)
    ? Math.max(0, Math.min(60, Math.round(parsedLimit)))
    : 60;

  let shiftTotalMins = 540; // Default 9-hour corporate shift

  if (
    shiftStartTime instanceof Date &&
    shiftEndTime instanceof Date &&
    !Number.isNaN(shiftStartTime.getTime()) &&
    !Number.isNaN(shiftEndTime.getTime())
  ) {
    const diffMins = Math.round((shiftEndTime.getTime() - shiftStartTime.getTime()) / 60000);
    if (diffMins > 0 && diffMins <= 1440) {
      shiftTotalMins = diffMins;
    }
  } else {
    const startStr =
      typeof shiftStartTime === 'string' && shiftStartTime.trim()
        ? shiftStartTime
        : shiftConfig?.startTime;
    const endStr =
      typeof shiftEndTime === 'string' && shiftEndTime.trim()
        ? shiftEndTime
        : shiftConfig?.endTime;

    if (startStr && endStr) {
      const sP = parseClockString(startStr);
      const eP = parseClockString(endStr);
      if (sP && eP) {
        let dur = (eP.hours * 60 + eP.minutes) - (sP.hours * 60 + sP.minutes);
        if (dur <= 0) dur += 1440;
        if (dur > 0 && dur <= 1440) {
          shiftTotalMins = dur;
        }
      }
    }
  }

  const requiredWorkingMins = Math.max(0, shiftTotalMins - breakLimitMins);
  const requiredWorkingHours = requiredWorkingMins / 60;
  const requiredWorkingHoursRounded = Math.round(requiredWorkingHours * 100) / 100;

  const halfDayWorkingMins = requiredWorkingMins / 2;
  const halfDayWorkingHours = halfDayWorkingMins / 60;
  const halfDayWorkingHoursRounded = Math.round(halfDayWorkingHours * 100) / 100;

  return {
    shiftTotalMins,
    breakLimitMins,
    requiredWorkingMins,
    requiredWorkingHours,
    requiredWorkingHoursRounded,
    halfDayWorkingMins,
    halfDayWorkingHours,
    halfDayWorkingHoursRounded,
  };
};

/**
 * Compare net workingHours against requiredWorkingMins using minute precision
 * so 2-decimal rounded DB values (e.g. 8.33 hrs for 500 mins) match accurately.
 */
const hasMetRequiredWorkingHours = (workingHours, requiredInfo) => {
  const hrs = Number(workingHours) || 0;
  const reqMins = Number(requiredInfo?.requiredWorkingMins ?? 480);
  return Math.round(hrs * 60) >= reqMins;
};

/**
 * Compare net workingHours against dynamic half-day threshold (half of requiredWorkingMins).
 * Examples (9h shift): 60m break -> 4h 00m (240m) | 40m break -> 4h 10m (250m) | 30m break -> 4h 15m (255m).
 */
const hasMetHalfDayWorkingHours = (workingHours, requiredInfo) => {
  const hrs = Number(workingHours) || 0;
  const halfDayMins = Number(
    requiredInfo?.halfDayWorkingMins ?? (Number(requiredInfo?.requiredWorkingMins ?? 480) / 2)
  );
  return Math.round(hrs * 60) >= halfDayMins;
};

const formatDurationHm = (totalMinutes) => {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}hr ${String(m).padStart(2, '0')}min`;
};

module.exports = {
  getRequiredWorkingInfo,
  hasMetRequiredWorkingHours,
  hasMetHalfDayWorkingHours,
  formatDurationHm,
};
