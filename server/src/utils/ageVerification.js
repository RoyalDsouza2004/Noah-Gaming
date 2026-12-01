import { TIMEZONE } from '../config/constants.js';

/**
 * Returns today's calendar { year, month, day } in IST (Asia/Kolkata).
 */
export function getTodayISTParts(referenceDate = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [y, m, d] = formatter.format(referenceDate).split('-').map(Number);
  return { year: y, month: m, day: d };
}

/**
 * Calculates exact age in full years from a Date (or YYYY-MM-DD string),
 * accounting for whether the birthday has occurred yet in the current year.
 */
export function calculateAgeFromDob(dobInput, referenceDate = new Date()) {
  if (!dobInput) return null;
  let birthYear, birthMonth, birthDay;

  if (typeof dobInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dobInput.trim())) {
    [birthYear, birthMonth, birthDay] = dobInput.trim().split('-').map(Number);
  } else {
    const d = new Date(dobInput);
    if (Number.isNaN(d.getTime())) return null;
    birthYear = d.getUTCFullYear();
    birthMonth = d.getUTCMonth() + 1;
    birthDay = d.getUTCDate();
  }

  const { year: todayYear, month: todayMonth, day: todayDay } = getTodayISTParts(referenceDate);
  let age = todayYear - birthYear;
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) {
    age -= 1;
  }
  return age;
}

/**
 * Strictly validates a Date of Birth input (YYYY-MM-DD), rejects invalid calendar dates,
 * future dates, and implausible dates (< 1900 or > 120 years old).
 */
export function parseAndValidateDob(dobInput, referenceDate = new Date()) {
  if (!dobInput || typeof dobInput !== 'string') {
    return { valid: false, error: 'Date of Birth is required.' };
  }

  const trimmed = dobInput.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return { valid: false, error: 'Date of Birth must be a valid date in YYYY-MM-DD format.' };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { valid: false, error: 'Please enter a valid Date of Birth.' };
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return { valid: false, error: 'Invalid calendar date for Date of Birth.' };
  }

  const { year: todayY, month: todayM, day: todayD } = getTodayISTParts(referenceDate);
  if (
    year > todayY ||
    (year === todayY && month > todayM) ||
    (year === todayY && month === todayM && day > todayD)
  ) {
    return { valid: false, error: 'Date of Birth cannot be in the future.' };
  }

  const age = calculateAgeFromDob(utcDate, referenceDate);
  if (age === null || age < 0 || age > 120) {
    return { valid: false, error: 'Please enter a valid Date of Birth.' };
  }

  return {
    valid: true,
    dateOfBirth: utcDate,
    age,
    isMinor: age < 18,
  };
}
