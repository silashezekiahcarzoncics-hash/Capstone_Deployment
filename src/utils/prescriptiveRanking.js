import { strategyMeta, RELIABILITY_GUIDANCE } from './prescriptivePresentation.js';

export const DEFAULT_REVIEW_SETTINGS = Object.freeze({ direction: 'desc', monthlyFormat: 'amount', yearlyFormat: 'amount' });
export const REVIEW_METRICS = [
    { value:'salesScore', label:'Sales Score', description:'Compares sales opportunities in the selected scope using sales strength, changes in sales, how often sales occur and category share. A higher score does not guarantee future success.' },
    { value:'forecastChange', label:'Expected Sales Growth', description:'Compares the forecast monthly average with the recent monthly average, using the selected amount or percentage format. Validated estimates come before exploratory estimates.' },
    { value:'yearOverYear', label:'Year-over-Year Sales Growth', description:'Compares matching complete months with the previous year, using the selected amount or percentage format.' },
    { value:'recentSales', label:'Recent Monthly Sales', description:'Shows where recorded recent monthly demand is highest or lowest.' },
    { value:'forecastSales', label:'Forecast Monthly Sales', description:'Shows where estimated future monthly demand is highest or lowest, with validated estimates first.' },
    { value:'consistency', label:'Sales Consistency', description:'Compares how regularly sales were recorded: the share of months reviewed that had sales.' },
    { value:'localShare', label:'Share of Local Sales', description:'Compares how much each category contributes to recorded revenue in its province.' },
    { value:'reliability', label:'Forecast Reliability', description: RELIABILITY_GUIDANCE + ' Strongest first puts validated forecasts before exploratory forecasts. Reverse the order to review weaker forecasts first. Unavailable forecasts stay last; within each group, lower average percentage error ranks higher.' }
];
const numeric = value => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
export const forecastChangeValue = row => row.forecastAvailable && numeric(row.forecastDemand)!==null && numeric(row.demand)!==null ? Number(row.forecastDemand)-Number(row.demand) : null;
export const reliabilityTier = row => !row.forecastAvailable ? 0 : row.forecastReliability==='backtested' ? 2 : 1;
export const reliabilityLabel = row => ['Unavailable','Exploratory','Validated'][reliabilityTier(row)];
export const consistencyValue = row => numeric(row.calendarMonths)>0 && numeric(row.activeMonths)!==null ? 100*row.activeMonths/row.calendarMonths : null;
export function reviewMetricValue(row, key, settings = DEFAULT_REVIEW_SETTINGS) {
    switch(key) {
        case 'forecastChange': return settings.monthlyFormat==='percent' ? (row.forecastAvailable ? numeric(row.forecastGrowth) : null) : forecastChangeValue(row);
        case 'yearOverYear': return numeric(settings.yearlyFormat==='percent' ? row.yoyGrowth : row.yoyChange);
        case 'recentSales': return numeric(row.demand);
        case 'forecastSales': return row.forecastAvailable ? numeric(row.forecastDemand) : null;
        case 'consistency': return consistencyValue(row);
        case 'localShare': return numeric(row.categoryShare);
        case 'reliability': return row.forecastAvailable && numeric(row.forecastMape)!==null ? -Number(row.forecastMape) : null;
        default: return numeric(row.opportunityScore);
    }
}
export function sortByReviewMetric(rows,key='salesScore',settings=DEFAULT_REVIEW_SETTINGS) {
    const direction=settings.direction==='asc'?1:-1;
    return [...rows].sort((a,b)=>{
        const x=reviewMetricValue(a,key,settings), y=reviewMetricValue(b,key,settings);
        // Unknown values always go last. Forecast-based demand/growth comparisons
        // prioritize validated forecasts, even when sorting ascending.
        if(key==='reliability') {
            const at=reliabilityTier(a),bt=reliabilityTier(b);
            if(!at||!bt) {if(at!==bt)return bt-at;}
            else if(at!==bt)return direction*(at-bt);
        } else {
            if(x===null && y!==null)return 1;
            if(y===null && x!==null)return -1;
            if(key==='forecastChange'||key==='forecastSales') {
                const tier=reliabilityTier(b)-reliabilityTier(a); if(tier)return tier;
            }
        }
        if(x===null&&y!==null)return 1;
        if(y===null&&x!==null)return -1;
        return direction*((x??0)-(y??0)) || (numeric(b.opportunityScore)??-1)-(numeric(a.opportunityScore)??-1) || String(a.key??'').localeCompare(String(b.key??''));
    });
}
// Export raw, full precision available fields for every matching sorted row, not a page.
export function salesPatternCsv(rows,target,actionText,reasonText) {
    const headers=['Province','Category','Region','Metric','Recent per month','Forecast per month','Monthly change amount','Monthly change (%)','Change vs last year amount','Change vs last year (%)','Comparable months last year','Months with sales','Months reviewed','Sales consistency (%)','Local category revenue share (%)','Overall category revenue share (%)','Forecast error (MAPE %)','Forecast reliability','Sales score','Recommended Action','Recommended business action','Recommendation reasoning'];
    const body=rows.map(r=>[r.province,r.category,r.region,target,r.demand,r.forecastAvailable?r.forecastDemand:null,forecastChangeValue(r),r.forecastAvailable?r.forecastGrowth:null,r.yoyChange,r.yoyGrowth,r.yoyMonthsCompared,r.activeMonths,r.calendarMonths,consistencyValue(r),r.categoryShare,r.overallCategoryShare,r.forecastAvailable?r.forecastMape:null,reliabilityLabel(r),r.opportunityScore,strategyMeta(r.strategy).title,actionText(r),reasonText(r)]);
    const cell=value=>{let str=String(value??'');if(typeof value==='string'&&/^[\s]*[=+\-@\t\r]/.test(str))str="'"+str;return '"'+str.replace(/"/g,'""')+'"';};
    return '\uFEFF'+[headers,...body].map(r=>r.map(cell).join(',')).join('\r\n');
}
