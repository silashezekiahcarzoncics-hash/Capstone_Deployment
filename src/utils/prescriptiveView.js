import { recommendationFilters, matchesRecommendation } from './checklistSelection.js';
import { sortByReviewMetric } from './prescriptiveRanking.js';

export function buildRecommendationView(data, selection = {}, reviewMetric = 'salesScore', settings) {
    const filters = recommendationFilters(selection, data?.categories || []);
    const all = data?.pairs || [];
    const rows = sortByReviewMetric(all.filter(row => matchesRecommendation(row, filters)), reviewMetric, settings);
    const eligibleRows = rows.filter(row => row.eligible);
    const selected = rows.find(row => row.key === selection.pairKey) || eligibleRows[0] || rows[0];
    const shortlist = [...eligibleRows, ...rows.filter(row => !row.eligible)].slice(0, 5);
    const selectedRank = selected?.eligible ? sortByReviewMetric(all.filter(row => row.eligible), 'salesScore').findIndex(row => row.key === selected.key) + 1 : null;
    return { filters, rows, eligibleRows, selected, shortlist, selectedRank };
}
export function shortlistCountLabel(shortlist, eligibleCount) {
    if (!shortlist.length) return 'No matching areas';
    if (!eligibleCount) return `${shortlist.length} ${shortlist.length === 1 ? 'area needs' : 'areas need'} more records`;
    const eligibleShown = shortlist.filter(row => row.eligible).length;
    return `${eligibleShown} of ${eligibleCount} matching areas with enough records` + (eligibleShown < shortlist.length ? ` · ${shortlist.length - eligibleShown} need more records` : '');
}
