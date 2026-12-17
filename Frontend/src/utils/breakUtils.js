/**
 * Break utility helpers for shift-wise break schedules, remaining time,
 * exceeded break penalties, and working hours calculation.
 */

export const parseTimeString = (timeStr) => {
  try {
    const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!match) return { hours: 9, minutes: 0 };
    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const period = match[3] ? match[3].toUpperCase() : null;
    if (period === 'PM' && hours !== 12) hours += 12;
    else if (period === 'AM' && hours === 12) hours = 0;
    return { hours, minutes: minutes || 0 };
  } catch (error) {
    return { hours: 9, minutes: 0 };
  }
};

export const formatMinutesToHm = (totalMinutes) => {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}hr ${m}min` : `${h}hr`;
};

export const getRequiredWorkingInfo = (totalBreakLimit = 60, shiftConfig = null) => {
  const parsed = Number(totalBreakLimit);
  const breakLimitMins = Number.isFinite(parsed)
    ? Math.max(0, Math.min(60, Math.round(parsed)))
    : 60;

  let shiftTotalMins = 540; // Standard 9-hour shift
  if (shiftConfig?.startTime && shiftConfig?.endTime) {
    const sP = parseTimeString(shiftConfig.startTime);
    const eP = parseTimeString(shiftConfig.endTime);
    let dur = (eP.hours * 60 + eP.minutes) - (sP.hours * 60 + sP.minutes);
    if (dur <= 0) dur += 1440;
    if (dur > 0 && dur <= 1440) {
      shiftTotalMins = dur;
    }
  }

  const requiredWorkingMins = Math.max(0, shiftTotalMins - breakLimitMins);
  const halfDayWorkingMins = requiredWorkingMins / 2;
  const halfDayCeilMins = Math.ceil(halfDayWorkingMins);
  return {
    shiftTotalMins,
    breakLimitMins,
    requiredWorkingMins,
    requiredWorkingHours: requiredWorkingMins / 60,
    formatted: formatMinutesToHm(requiredWorkingMins),
    halfDayWorkingMins,
    halfDayWorkingHours: halfDayWorkingMins / 60,
    halfDayFormatted: formatMinutesToHm(halfDayCeilMins),
  };
};

export const calculateBreakWindowDuration = (
  disabled,
  allowAnytime,
  anytimeMins,
  fallbackAnytime,
  startStr,
  endStr
) => {
  if (disabled) return 0;
  if (allowAnytime) {
    const parsed = Number(anytimeMins);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackAnytime;
  }
  if (startStr && endStr) {
    const sP = parseTimeString(startStr);
    const eP = parseTimeString(endStr);
    let dur = (eP.hours * 60 + eP.minutes) - (sP.hours * 60 + sP.minutes);
    if (dur < 0) dur += 1440;
    return dur;
  }
  return 0;
};

export const getShiftBreakAllocation = (shiftConfig, totalBreakLimit = 60) => {
  const limit = Math.max(0, Number(totalBreakLimit) || 0);
  if (!shiftConfig) {
    return {
      limit,
      lunchMins: 0,
      ref1Mins: 0,
      ref2Mins: 0,
      totalMins: 0,
      remainingMins: limit,
      overMins: 0,
      isSettled: limit === 0,
      isUnder: limit > 0,
      isOver: false,
      status: limit === 0 ? 'balanced' : 'under',
      warningTitle: '',
      warningMessage: '',
    };
  }

  const lunchMins = calculateBreakWindowDuration(
    shiftConfig.disableLunch,
    shiftConfig.allowLunchAnytime,
    shiftConfig.lunchAnytimeMinutes,
    30,
    shiftConfig.lunchStartTime || shiftConfig.lunchTime,
    shiftConfig.lunchEndTime
  );
  const ref1Mins = calculateBreakWindowDuration(
    shiftConfig.disableRefreshment1,
    shiftConfig.allowRefreshment1Anytime,
    shiftConfig.refreshment1AnytimeMinutes,
    15,
    shiftConfig.refreshment1StartTime,
    shiftConfig.refreshment1EndTime
  );
  const ref2Mins = calculateBreakWindowDuration(
    shiftConfig.disableRefreshment2,
    shiftConfig.allowRefreshment2Anytime,
    shiftConfig.refreshment2AnytimeMinutes,
    15,
    shiftConfig.refreshment2StartTime,
    shiftConfig.refreshment2EndTime
  );

  const totalMins = lunchMins + ref1Mins + ref2Mins;
  const remainingMins = Math.max(0, limit - totalMins);
  const overMins = Math.max(0, totalMins - limit);
  const isSettled = totalMins === limit;
  const isUnder = totalMins < limit;
  const isOver = totalMins > limit;
  const status = isSettled ? 'balanced' : isOver ? 'over' : 'under';

  const windows = [
    { key: 'lunch', label: 'Lunch Break', mins: lunchMins, disabled: Boolean(shiftConfig.disableLunch) },
    { key: 'ref1', label: '1st Refreshment Break', mins: ref1Mins, disabled: Boolean(shiftConfig.disableRefreshment1) },
    { key: 'ref2', label: '2nd Refreshment Break', mins: ref2Mins, disabled: Boolean(shiftConfig.disableRefreshment2) },
  ];

  const enabledSummary = windows
    .filter((w) => !w.disabled)
    .map((w) => `${w.label} (${w.mins} min)`)
    .join(' + ');
  const disabledLabels = windows.filter((w) => w.disabled).map((w) => w.label);
  const disabledText = disabledLabels.length > 0 ? disabledLabels.join(' & ') : '';

  let warningTitle = '';
  let warningMessage = '';

  if (isSettled) {
    warningTitle = `Break Limit Settled (${totalMins}/${limit} min)`;
    warningMessage = enabledSummary
      ? `Total ${limit} min break limit is properly divided: ${enabledSummary}.`
      : `Total break limit is set to 0 min and all break windows are disabled.`;
  } else if (isOver) {
    warningTitle = `Exceeds Break Limit by ${overMins} min`;
    warningMessage = `You have set a ${limit} min total break limit, but currently allocated ${totalMins} min (${enabledSummary || '0 min'}). Please reduce active break time or disable a break so total equals ${limit} min before saving.`;
  } else {
    warningTitle = `${remainingMins} min Remaining to Settle`;
    if (disabledLabels.length === 3) {
      warningMessage = `You have set a ${limit} min total break limit, and all break windows are disabled. Enable break window(s) and allocate all ${limit} min before saving.`;
    } else if (disabledLabels.length === 2 && !shiftConfig.disableLunch) {
      warningMessage = `You have set ${limit} min total limit, allocated ${lunchMins} min for Lunch Break, and disabled ${disabledText}. The remaining ${remainingMins} min still needs to be settled before saving — either enable Refreshment Break(s) to split the rest (e.g., 15–15 min or 20–10 min), or allot the complete ${limit} min limit to Lunch Break.`;
    } else if (disabledLabels.length > 0) {
      warningMessage = `You have set ${limit} min total limit, allocated ${enabledSummary || '0 min'} (${totalMins} min total), and disabled ${disabledText}. The remaining ${remainingMins} min still needs to be settled before saving — either adjust enabled break(s) or enable ${disabledText} so the total equals ${limit} min.`;
    } else {
      warningMessage = `You have set ${limit} min total limit and currently allocated ${enabledSummary} (${totalMins} min total). Please allocate the remaining ${remainingMins} min across your break windows before saving.`;
    }
  }

  return {
    limit,
    lunchMins,
    ref1Mins,
    ref2Mins,
    totalMins,
    remainingMins,
    overMins,
    isSettled,
    isUnder,
    isOver,
    status,
    warningTitle,
    warningMessage,
  };
};

export const getShiftTotalBreakMinutes = (shiftConfig) => {
  if (!shiftConfig) return null;
  return (
    calculateBreakWindowDuration(
      shiftConfig.disableLunch,
      shiftConfig.allowLunchAnytime,
      shiftConfig.lunchAnytimeMinutes,
      30,
      shiftConfig.lunchStartTime || shiftConfig.lunchTime,
      shiftConfig.lunchEndTime
    ) +
    calculateBreakWindowDuration(
      shiftConfig.disableRefreshment1,
      shiftConfig.allowRefreshment1Anytime,
      shiftConfig.refreshment1AnytimeMinutes,
      15,
      shiftConfig.refreshment1StartTime,
      shiftConfig.refreshment1EndTime
    ) +
    calculateBreakWindowDuration(
      shiftConfig.disableRefreshment2,
      shiftConfig.allowRefreshment2Anytime,
      shiftConfig.refreshment2AnytimeMinutes,
      15,
      shiftConfig.refreshment2StartTime,
      shiftConfig.refreshment2EndTime
    )
  );
};

export const isBreakDisabledInShift = (breakType, shiftConfig) => {
  if (!shiftConfig) return false;
  if (breakType === 'Lunch Break') return Boolean(shiftConfig.disableLunch);
  if (breakType === '1st Refreshment Break') return Boolean(shiftConfig.disableRefreshment1);
  if (breakType === '2nd Refreshment Break') return Boolean(shiftConfig.disableRefreshment2);
  if (breakType === 'Tea Break' || breakType === 'Refreshment Break') {
    return Boolean(shiftConfig.disableRefreshment1 && shiftConfig.disableRefreshment2);
  }
  return false;
};

export const getBreakScheduleInfo = (breakType, shiftConfig) => {
  // If briefing or meeting or other:
  const isMeeting = breakType === 'Briefing/Meeting' || breakType === 'Breifing/Meeting' || (typeof breakType === 'string' && (breakType.toLowerCase().includes('meeting') || breakType.toLowerCase().includes('briefing') || breakType.toLowerCase() === 'other'));
  if (isMeeting) {
    return {
      startStr: 'Anytime',
      endStr: 'Anytime',
      allowAnytime: true,
      isUnlimited: true,
      windowDuration: 999999
    };
  }

  if (isBreakDisabledInShift(breakType, shiftConfig)) {
    return {
      startStr: null,
      endStr: null,
      allowAnytime: false,
      isDisabled: true,
      windowDuration: 0
    };
  }

  let startStr = null, endStr = null, allowAnytime = false, anytimeMinutes = 15;

  if (breakType === 'Lunch Break') {
    startStr = shiftConfig?.lunchStartTime || shiftConfig?.lunchTime;
    endStr = shiftConfig?.lunchEndTime;
    allowAnytime = Boolean(shiftConfig?.allowLunchAnytime);
    anytimeMinutes = Number(shiftConfig?.lunchAnytimeMinutes) || 30;
  } else if (breakType === '1st Refreshment Break' || breakType === 'Tea Break' || breakType === 'Refreshment Break') {
    startStr = shiftConfig?.refreshment1StartTime;
    endStr = shiftConfig?.refreshment1EndTime;
    allowAnytime = Boolean(shiftConfig?.allowRefreshment1Anytime);
    anytimeMinutes = Number(shiftConfig?.refreshment1AnytimeMinutes) || 15;
  } else if (breakType === '2nd Refreshment Break') {
    startStr = shiftConfig?.refreshment2StartTime;
    endStr = shiftConfig?.refreshment2EndTime;
    allowAnytime = Boolean(shiftConfig?.allowRefreshment2Anytime);
    anytimeMinutes = Number(shiftConfig?.refreshment2AnytimeMinutes) || 15;
  } else {
    return {
      startStr: 'Anytime',
      endStr: 'Anytime',
      allowAnytime: true,
      isUnlimited: true,
      windowDuration: 999999
    };
  }

  if (allowAnytime) {
    return { startStr: 'Anytime', endStr: 'Anytime', allowAnytime: true, windowDuration: anytimeMinutes };
  }

  const sP = parseTimeString(startStr);
  const eP = parseTimeString(endStr);
  let windowDuration = (eP.hours * 60 + eP.minutes) - (sP.hours * 60 + sP.minutes);
  if (windowDuration < 0) windowDuration += 1440;

  return {
    startStr,
    endStr,
    allowAnytime: false,
    windowDuration: windowDuration || (breakType === 'Lunch Break' ? 30 : 15)
  };
};

export const getBreakWindowStatus = (breakType, shiftConfig, now = new Date()) => {
  const info = getBreakScheduleInfo(breakType, shiftConfig);
  if (info?.isDisabled) {
    return {
      canStart: false,
      windowStatus: 'disabled',
      isDisabled: true,
      message: `${breakType} is not allowed for your shift.`,
      allowedMins: 0,
      allowedDurationMins: 0,
      isAnytime: false,
      startTime: null,
      endTime: null,
      startStr: null,
      endStr: null,
      info
    };
  }

  if (!info || info.allowAnytime) {
    const dur = info ? info.windowDuration : (breakType === 'Lunch Break' ? 30 : 15);
    return {
      canStart: true,
      windowStatus: 'anytime',
      message: `Flexible break: can be taken anytime during your shift (${dur} mins allowed).`,
      allowedMins: dur,
      allowedDurationMins: dur,
      isAnytime: true,
      startTime: 'Anytime',
      endTime: 'Anytime',
      startStr: 'Anytime',
      endStr: 'Anytime',
      info: info || { startStr: 'Anytime', endStr: 'Anytime', allowAnytime: true, windowDuration: dur }
    };
  }

  const sP = parseTimeString(info.startStr);
  const eP = parseTimeString(info.endStr);
  const currentTotalMins = now.getHours() * 60 + now.getMinutes();

  const startMins = sP.hours * 60 + sP.minutes;
  const endMins = eP.hours * 60 + eP.minutes;

  if (currentTotalMins < startMins) {
    return {
      canStart: false,
      windowStatus: 'early',
      message: `Window opens at ${info.startStr}. You cannot take this break before ${info.startStr}.`,
      allowedMins: 0,
      allowedDurationMins: info.windowDuration,
      isAnytime: false,
      startTime: info.startStr,
      endTime: info.endStr,
      startStr: info.startStr,
      endStr: info.endStr,
      info
    };
  }

  if (currentTotalMins >= endMins) {
    return {
      canStart: false,
      windowStatus: 'ended',
      message: `Window ended at ${info.endStr}. You can no longer take this break today.`,
      allowedMins: 0,
      allowedDurationMins: info.windowDuration,
      isAnytime: false,
      startTime: info.startStr,
      endTime: info.endStr,
      startStr: info.startStr,
      endStr: info.endStr,
      info
    };
  }

  // Currently inside window
  const remainingMins = Math.max(0, endMins - currentTotalMins);
  const allowedMins = Math.min(info.windowDuration, remainingMins);
  const lateMins = Math.max(0, currentTotalMins - startMins);

  let note = null;
  if (lateMins > 0) {
    note = `Starting ${lateMins} min late leaves ${allowedMins} min break (ends at ${info.endStr}). Any time taken past ${info.endStr} will be subtracted from your working hours.`;
  } else {
    note = `Break window is ${info.startStr} – ${info.endStr} (${allowedMins} min limit).`;
  }

  return {
    canStart: true,
    windowStatus: 'open',
    message: note,
    allowedMins,
    allowedDurationMins: info.windowDuration,
    lateMins,
    isAnytime: false,
    startTime: info.startStr,
    endTime: info.endStr,
    startStr: info.startStr,
    endStr: info.endStr,
    info
  };
};

export const calculateActiveBreakStatus = (activeBreak, shiftConfig, elapsedSecs) => {
  if (!activeBreak) return null;
  const breakType = activeBreak.breakType || activeBreak.type;
  const bType = String(breakType || '').toLowerCase();
  const isMeeting = bType.includes('meeting') || bType.includes('briefing') || bType === 'other';

  if (isMeeting) {
    return {
      breakType,
      scheduledStartTime: null,
      scheduledEndTime: null,
      allowedDurationMins: null,
      allowedSecs: null,
      isExceeded: false,
      exceededSecs: 0,
      remainingSecs: null,
      exceededMinutes: 0,
      isUnlimited: true
    };
  }

  const info = getBreakScheduleInfo(breakType, shiftConfig);

  const start = new Date(activeBreak.startTime);
  let allowedDurationMins = activeBreak.allowedDuration;

  let scheduledStartTime = activeBreak.scheduledStartTime || (info ? info.startStr : null);
  let scheduledEndTime = activeBreak.scheduledEndTime || (info ? info.endStr : null);
  let windowDuration = info ? info.windowDuration : (breakType === 'Lunch Break' ? 30 : 15);

  if (!allowedDurationMins) {
    if (info && !info.allowAnytime && scheduledEndTime) {
      const eP = parseTimeString(scheduledEndTime);
      const schedEnd = new Date(start);
      schedEnd.setHours(eP.hours, eP.minutes, 0, 0);
      if (schedEnd < start && eP.hours < 12) schedEnd.setDate(schedEnd.getDate() + 1);
      allowedDurationMins = Math.max(0, Math.round((schedEnd - start) / 60000));
      allowedDurationMins = Math.min(windowDuration, allowedDurationMins);
    } else {
      allowedDurationMins = windowDuration;
    }
  }

  const allowedSecs = (allowedDurationMins || 15) * 60;
  const isExceeded = elapsedSecs > allowedSecs;
  const exceededSecs = isExceeded ? elapsedSecs - allowedSecs : 0;
  const remainingSecs = !isExceeded ? allowedSecs - elapsedSecs : 0;

  return {
    breakType,
    scheduledStartTime,
    scheduledEndTime,
    allowedDurationMins,
    allowedSecs,
    isExceeded,
    exceededSecs,
    remainingSecs,
    exceededMinutes: Math.ceil(exceededSecs / 60)
  };
};

export const calculateBreakDeductionSecs = (b, shiftConfig, now = new Date()) => {
  const bType = String(b?.breakType || b?.type || '').toLowerCase();
  if (bType.includes('meeting') || bType.includes('briefing') || bType === 'other') {
    return 0; // Never deduct Briefing/Meeting or Other from working hours
  }

  const start = new Date(b.startTime);
  const end = b.endTime ? new Date(b.endTime) : now;
  const actualDurSecs = Math.max(0, Math.round((end - start) / 1000));

  const info = getBreakScheduleInfo(b.breakType, shiftConfig);
  let windowDurationSecs = (info && info.windowDuration ? info.windowDuration : (b.allowedDuration || (b.breakType === 'Lunch Break' ? 30 : 15))) * 60;
  let scheduledEndStr = b.scheduledEndTime || (info ? info.endStr : null);

  let exceededSecs = 0;
  if (b.exceededMinutes !== undefined && b.exceededMinutes !== null && b.exceededMinutes > 0) {
    exceededSecs = b.exceededMinutes * 60;
  } else if (scheduledEndStr && scheduledEndStr !== 'Anytime' && (!info || !info.allowAnytime)) {
    const eP = parseTimeString(scheduledEndStr);
    const schedEnd = new Date(start);
    schedEnd.setHours(eP.hours, eP.minutes, 0, 0);
    if (schedEnd < start && eP.hours < 12) schedEnd.setDate(schedEnd.getDate() + 1);
    if (end > schedEnd) {
      exceededSecs = Math.max(0, Math.round((end - schedEnd) / 1000));
    }
  } else {
    const allowedSecs = (b.allowedDuration ? b.allowedDuration * 60 : windowDurationSecs);
    if (actualDurSecs > allowedSecs) {
      exceededSecs = actualDurSecs - allowedSecs;
    }
  }

  if (exceededSecs > 0) {
    return windowDurationSecs + exceededSecs;
  } else {
    return actualDurSecs;
  }
};


export const formatDurationHMS = (seconds) => {
  const s = Math.max(0, Math.floor(seconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const getBreakExceededSeconds = (b, shiftConfig, now = new Date()) => {
  if (!b) return 0;
  const bType = String(b?.breakType || b?.type || '').toLowerCase();
  if (bType.includes('meeting') || bType.includes('briefing') || bType === 'other') {
    return 0;
  }

  if (b.exceededSeconds !== undefined && b.exceededSeconds !== null && b.exceededSeconds > 0) {
    return b.exceededSeconds;
  }

  const start = new Date(b.startTime);
  const end = b.endTime ? new Date(b.endTime) : now;
  const actualDurSecs = Math.max(0, Math.round((end - start) / 1000));

  const info = getBreakScheduleInfo(b.breakType, shiftConfig);
  let windowDurationSecs = (info && info.windowDuration ? info.windowDuration : (b.allowedDuration || (b.breakType === 'Lunch Break' ? 30 : 15))) * 60;
  let scheduledEndStr = b.scheduledEndTime || (info ? info.endStr : null);

  if (scheduledEndStr && scheduledEndStr !== 'Anytime' && (!info || !info.allowAnytime)) {
    const eP = parseTimeString(scheduledEndStr);
    const schedEnd = new Date(start);
    schedEnd.setHours(eP.hours, eP.minutes, 0, 0);
    if (schedEnd < start && eP.hours < 12) schedEnd.setDate(schedEnd.getDate() + 1);
    if (end > schedEnd) {
      return Math.max(0, Math.round((end - schedEnd) / 1000));
    }
    return 0;
  } else {
    const allowedSecs = (b.allowedDuration ? b.allowedDuration * 60 : windowDurationSecs);
    if (actualDurSecs > allowedSecs) {
      return actualDurSecs - allowedSecs;
    }
    return 0;
  }
};

export const formatExceededTime = (exceededSecs) => {
  if (!exceededSecs || exceededSecs <= 0) return '';
  const mins = Math.floor(exceededSecs / 60);
  const secs = Math.floor(exceededSecs % 60);
  if (mins > 0 && secs > 0) {
    return `${mins}m ${secs}s`;
  } else if (mins > 0) {
    return `${mins}m`;
  } else {
    return `${secs}s`;
  }
};
