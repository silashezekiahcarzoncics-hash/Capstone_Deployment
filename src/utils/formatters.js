// Reuse immutable Intl formatter instances across chart, table and KPI renders.
export const pesoFormatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 });
export const wholeFormatter = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 });
export const decimalFormatter = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 1 });
export const twoDecimalFormatter = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });
export const compactPesoFormatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', notation: 'compact', maximumFractionDigits: 2 });
export const wholePesoFormatter = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', notation: 'standard', maximumFractionDigits: 0 });
export const longMonthFormatter = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const shortMonthYearFormatter = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
