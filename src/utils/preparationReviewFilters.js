// null means all current values; [] deliberately matches none. Keep filter
// state local to the review dialog, never alter data or analysis scope.
export const reviewOptions = (rows, field) => [...new Set(rows.map(row => String(row[field] ?? '').trim() || 'Unclassified'))].sort((a,b) => a.localeCompare(b));
export function filterReviewRows(rows, { status = 'all', search = '', fields = [], selections = {} } = {}) {
    const term = search.trim().toLowerCase();
    return rows.filter(row => (status === 'all' || (status === 'mapped' ? row.status === 'Mapped' : row.status !== 'Mapped')) &&
        (!term || fields.some(field => String(row[field] ?? '').toLowerCase().includes(term))) &&
        Object.entries(selections).every(([field, values]) => values === null || values.includes(String(row[field] ?? '').trim() || 'Unclassified')));
}
export function toggleReviewValue(selection, options, value) {
    const selected = selection === null ? options : selection.filter(item => options.includes(item));
    const next = selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value];
    return options.every(item => next.includes(item)) ? null : next;
}
export function reconcilePublishedCategories(selection, categories) {
    if (!Array.isArray(selection) || selection.length === 0 || !Array.isArray(categories)) return selection;
    const retained = selection.filter(category => categories.includes(category));
    // Never silently keep an obsolete, nonempty selection that matches nothing.
    return retained.length ? retained : null;
}
