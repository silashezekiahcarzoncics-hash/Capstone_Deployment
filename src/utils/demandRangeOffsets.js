// Report the actual distance from the displayed projection to each bound.
// The forecast engine clips the lower bound to zero, so half of the band
// width is not necessarily an error allowance on either side.
export function demandRangeOffsets(point) {
    if (!point || [point.value, point.lower, point.upper].some(value => value == null || !Number.isFinite(value))) return null;
    const { value, lower, upper } = point;
    if (lower > value || upper < value) return null;
    const below = value - lower;
    const above = upper - value;
    // Ignore floating-point noise, but not a genuinely clipped range.
    const symmetric = Math.abs(below - above) <= Number.EPSILON * 8 * Math.max(1, Math.abs(value), Math.abs(upper), Math.abs(lower));
    return { below, above, symmetric, clipped: lower === 0 && !symmetric && above > below,
        belowPct: value > 0 ? below / value * 100 : null };
}
