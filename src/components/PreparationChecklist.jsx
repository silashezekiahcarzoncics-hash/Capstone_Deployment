import { useEffect, useId, useRef, useState } from 'react';
import { toggleReviewValue } from '../utils/preparationReviewFilters.js';

export default function PreparationChecklist({ label, options, selection, onChange }) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const id = useId();
    const selected = selection === null ? options : selection.filter(value => options.includes(value));
    const all = options.length > 0 && selected.length === options.length;
    useEffect(() => {
        if (!open) return;
        const outside = event => { if (!ref.current?.contains(event.target)) setOpen(false); };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
    }, [open]);
    return <div className="prep-checklist" ref={ref} onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); ref.current?.querySelector('button')?.focus(); }
    }}>
        <button type="button" className={`outline-button tiny ${selection !== null ? 'active' : ''}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            {label}: {all || selection === null ? 'All' : `${selected.length} selected`} ▾
        </button>
        {open && <fieldset className="prep-checklist-menu" id={id} aria-label={`Filter ${label.toLowerCase()}`}>
            <label><input type="checkbox" checked={all} disabled={!options.length} onChange={() => onChange(all ? [] : null)} /> Select all</label>
            {options.map(value => <label key={value}><input type="checkbox" checked={selected.includes(value)} onChange={() => onChange(toggleReviewValue(selection, options, value))} /> {value}</label>)}
            {!options.length && <p>No values available.</p>}
        </fieldset>}
    </div>;
}
