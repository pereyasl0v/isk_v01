import {getDigitizationPeriod} from './digitization-period.mjs';

export const WB_ACTIVITY_REFRESH_MS = 10 * 60 * 1000;

export function wbOverviewPeriod(days, now = new Date()) {
 const closed = getDigitizationPeriod(days, now);
 const nextDay = value => new Date(Date.parse(value + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
 return {from: nextDay(closed.from), to: nextDay(closed.to)};
}

export function wbActivityFresh(activity, period, now = new Date()) {
 if (!activity || activity.order_feed_version !== 1 || activity.start > period.from || activity.end < period.to) return false;
 const age = now.getTime() - Date.parse(activity.at);
 return Number.isFinite(age) && age >= 0 && age < WB_ACTIVITY_REFRESH_MS;
}

export function wbAccountPeriod(activity,now=new Date(),requestedFrom){
 const period=wbOverviewPeriod(14,now),oldest=wbOverviewPeriod(90,now).from;
 for(const first of [activity?.start,requestedFrom])if(first&&first<period.from)period.from=first<oldest?oldest:first;
 return period;
}

export function wbAccountUpdatedAt(data){
 const times=[data?.activity?.at,data?.stocks?.at];
 return times.every(value=>value&&Number.isFinite(Date.parse(value)))
  ?times.reduce((oldest,value)=>Date.parse(value)<Date.parse(oldest)?value:oldest):undefined;
}
