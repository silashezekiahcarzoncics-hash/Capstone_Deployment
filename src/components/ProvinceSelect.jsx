import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../styles/province-select.css';

export default function ProvinceSelect({ provinces = [], value = '', onChange, portalMenu = false }) {
    const [open, setOpen] = useState(false);
    const [menuStyle, setMenuStyle] = useState(null);
    const rootRef = useRef(null);
    const menuRef = useRef(null);
    const listId = useId();
    const names = [...new Set([
        ...provinces.map(item => typeof item === 'string' ? item : item.name),
        ...(value && !provinces.some(item => (typeof item === 'string' ? item : item.name) === value) ? [value] : []),
    ])];
    const selected = value && names.includes(value) ? value : '';
    const label = selected || 'All Provinces';

    useEffect(() => {
        if (!open) return undefined;
        const updatePosition = () => {
            const trigger = rootRef.current?.querySelector('.province-select-trigger');
            if (!trigger) return;
            const rect = trigger.getBoundingClientRect();
            const margin = 8;
            const width = Math.min(rect.width, window.innerWidth - margin * 2);
            const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
            setMenuStyle({
                position: 'fixed',
                zIndex: 1102,
                left,
                top: rect.bottom + 4,
                width,
                maxHeight: Math.max(40, Math.min(280, window.innerHeight - rect.bottom - margin)),
            });
        };
        if (portalMenu) updatePosition();
        const closeOutside = event => {
            if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
        };
        const closeEscape = event => { if (event.key === 'Escape') setOpen(false); };
        document.addEventListener('pointerdown', closeOutside);
        document.addEventListener('keydown', closeEscape);
        if (portalMenu) {
            window.addEventListener('resize', updatePosition);
            window.addEventListener('scroll', updatePosition, true);
        }
        return () => {
            document.removeEventListener('pointerdown', closeOutside);
            document.removeEventListener('keydown', closeEscape);
            if (portalMenu) {
                window.removeEventListener('resize', updatePosition);
                window.removeEventListener('scroll', updatePosition, true);
            }
        };
    }, [open, portalMenu]);

    const menu = open && <div
        ref={menuRef}
        className="province-select-menu"
        id={listId}
        role="listbox"
        aria-label="Province"
        style={portalMenu ? menuStyle || { visibility: 'hidden' } : undefined}
    >
        <button type="button" role="option" aria-selected={!selected} className={!selected ? 'selected' : ''} onClick={() => { onChange(''); setOpen(false); }}>All Provinces</button>
        {names.map(name => <button type="button" role="option" aria-selected={selected === name} className={selected === name ? 'selected' : ''} key={name} onClick={() => { onChange(name); setOpen(false); }}>{name}</button>)}
    </div>;

    return <div className="province-select rd-field" ref={rootRef}>
        <span>Province</span>
        <button type="button" className="province-select-trigger" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} title={label} onClick={() => setOpen(current => !current)}>
            <strong>{label}</strong><span aria-hidden="true">▾</span>
        </button>
        {portalMenu ? (menu && menuStyle && createPortal(menu, document.body)) : menu}
    </div>;
}
