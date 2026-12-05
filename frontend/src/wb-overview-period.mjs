import {getDigitizationPeriod} from './digitization-period.mjs';

export const WB_ACTIVITY_REFRESH_MS = 10 * 60 * 1000;

export function wbOverviewPeriod(days, now = new Date()) {
 const closed = getDigitizationPeriod(days, now);
 const nextDay = value => new Date(Date.parse(value + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
 return {from: nextDay(closed.from), to: nextDay(closed.to)};
}

export function wbActivityFresh(activity, period, now = new Date()) {
 if (!activity || activity.start > period.from || activity.end < period.to) return false;
 const age = now.getTime() - Date.parse(activity.at);
 return Number.isFinite(age) && age >= 0 && age < WB_ACTIVITY_REFRESH_MS;
}
