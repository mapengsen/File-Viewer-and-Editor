export function loadRowMarks(key: string): number[] {
    try {
        const rows = JSON.parse(localStorage.getItem(key) || '[]');
        return Array.isArray(rows) ? rows.filter(row => Number.isSafeInteger(row) && row >= 0) : [];
    } catch { return []; }
}

export function saveRowMarks(key: string, rows: Iterable<number>) {
    try { localStorage.setItem(key, JSON.stringify([...rows])); } catch { }
}

export function toggleRowMarks(current: Iterable<number>, start: number, end: number) {
    const marks = new Set(current);
    const first = Math.min(start, end);
    const last = Math.max(start, end);
    let clear = true;
    for (let row = first; row <= last; row++) if (!marks.has(row)) { clear = false; break; }
    for (let row = first; row <= last; row++) clear ? marks.delete(row) : marks.add(row);
    return marks;
}
