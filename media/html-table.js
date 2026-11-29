'use strict';

function emptyTableCell(row, header, reference) {
  const cell = row.ownerDocument.createElement(header ? 'th' : 'td');
  if (header) cell.scope = 'col';
  if (reference?.localName === cell.localName) {
    for (const name of ['class', 'style', 'align', 'valign', 'scope']) {
      const value = reference.getAttribute(name);
      if (value !== null) cell.setAttribute(name, value);
    }
  } else if (reference) {
    for (const name of ['border', 'padding', 'vertical-align']) {
      cell.style.setProperty(name, reference.style.getPropertyValue(name));
    }
  }
  cell.append(row.ownerDocument.createElement('br'));
  return cell;
}

function createHtmlTable(page, rows, columns) {
  const table = page.createElement('table');
  const head = table.createTHead();
  const body = table.createTBody();
  for (let r = 0; r < rows; r++) {
    const row = (r === 0 ? head : body).insertRow();
    for (let c = 0; c < columns; c++) {
      row.append(emptyTableCell(row, r === 0));
    }
  }
  return table;
}

function styleInsertedTable(table) {
  table.style.cssText = 'width: 100%; border-collapse: collapse;';
  for (const row of table.rows) {
    for (const cell of row.cells) {
      const alignment = cell.style.textAlign;
      cell.style.cssText = 'border: 1px solid #ccc; padding: 8px 12px; vertical-align: middle;';
      if (cell.localName === 'th') {
        if (!cell.scope) cell.scope = 'col';
        cell.style.backgroundColor = '#f1f1f1';
        cell.style.color = '#202124';
        cell.style.textAlign = 'center';
        cell.style.fontWeight = 'bold';
      }
      if (alignment) cell.style.textAlign = alignment;
    }
  }
}

function readTableGrid(table) {
  const rows = [...table.rows];
  const slots = rows.map(() => []);
  const origins = new Map();
  const groupEnds = new Map(rows.map((row, index) => [row.parentElement, index + 1]));
  let width = 0;
  for (let row = 0; row < rows.length; row++) {
    const end = groupEnds.get(rows[row].parentElement);
    let column = 0;
    for (const cell of rows[row].cells) {
      while (slots[row][column]) column++;
      const height = Math.min(cell.rowSpan || end - row, end - row);
      const entry = { cell, row, column, height, width: cell.colSpan };
      origins.set(cell, entry);
      for (let y = row; y < row + height; y++) {
        for (let x = column; x < column + entry.width; x++) {
          if (slots[y][x]) return undefined;
          slots[y][x] = entry;
        }
      }
      column += entry.width;
      width = Math.max(width, column);
    }
  }
  return { table, rows, slots, origins, width };
}

function insertHtmlRow(grid, entry, below) {
  const { table, rows, slots, width } = grid;
  const current = rows[entry.row];
  const section = current.parentElement;
  const index = entry.row + Number(below);
  const row = table.ownerDocument.createElement('tr');
  const covered = new Set();
  let reference = slots[entry.row];
  if (below && section.localName === 'thead' && rows[index]?.parentElement !== section) {
    const body = table.tBodies[0] || table.createTBody();
    reference = slots[rows.indexOf(body.rows[0])] || reference;
    body.prepend(row);
  } else {
    for (const span of new Set(slots[index - 1])) {
      if (!span || rows[span.row].parentElement !== section) continue;
      const extendToEnd = span.cell.rowSpan === 0;
      const reachesNewRow = span.row + span.height > index;
      const coversNewLastRow = below && rows[index]?.parentElement !== section && span.row + span.cell.rowSpan > index;
      if (!extendToEnd && !reachesNewRow && !coversNewLastRow) continue;
      if (!extendToEnd && reachesNewRow) span.cell.rowSpan++;
      for (let col = span.column; col < span.column + span.width; col++) covered.add(col);
    }
    section.insertBefore(row, below ? current.nextSibling : current);
  }
  let next;
  for (let col = 0; col < width; col++) {
    if (covered.has(col)) continue;
    const ref = reference[col]?.cell;
    const header = row.parentElement.localName === 'thead' || ref?.getAttribute('scope') === 'row';
    const cell = emptyTableCell(row, header, ref);
    row.append(cell);
    if (!next || col === entry.column) next = cell;
  }
  return next || entry.cell;
}

function deleteHtmlRow(grid, entry) {
  const { rows, slots, origins } = grid;
  if (rows.length <= 1) return entry.cell;
  const row = rows[entry.row];
  const next = rows[entry.row + 1];
  for (const span of new Set(slots[entry.row])) {
    if (!span) continue;
    if (span.row < entry.row) {
      if (span.cell.rowSpan > 1) span.cell.rowSpan--;
    } else if (span.height > 1) {
      const before = [...next.cells].find(cell => origins.get(cell).column > span.column);
      next.insertBefore(span.cell, before || null);
      if (span.cell.rowSpan > 1) span.cell.rowSpan--;
    }
  }
  row.remove();
  return nearbyTableCell(grid.table, entry.row, entry.column);
}

function insertHtmlColumn(grid, entry, right) {
  const { table, rows, slots, origins } = grid;
  const index = entry.column + (right ? entry.width : 0);
  const widened = new Set();
  let next;
  rows.forEach((row, r) => {
    const left = slots[r][index - 1];
    const right = slots[r][index];
    if (left && left === right) {
      if (!widened.has(left.cell)) left.cell.colSpan++;
      widened.add(left.cell);
      return;
    }
    const before = [...row.cells].find(cell => origins.get(cell).column >= index);
    const ref = (right || left)?.cell;
    const header = row.parentElement.localName === 'thead' || ref?.getAttribute('scope') === 'col';
    for (let column = slots[r].length; column < index; column++) row.append(emptyTableCell(row, header, ref));
    const cell = emptyTableCell(row, header, ref);
    row.insertBefore(cell, before || null);
    if (r === entry.row) next = cell;
  });
  updateTableColumnGroup(table, index, true);
  return next || entry.cell;
}

function deleteHtmlColumn(grid, entry) {
  if (grid.width <= 1) return entry.cell;
  for (const span of new Set(grid.slots.map(row => row[entry.column]))) {
    if (!span) continue;
    if (span.width > 1) span.cell.colSpan--;
    else span.cell.remove();
  }
  updateTableColumnGroup(grid.table, entry.column, false);
  return nearbyTableCell(grid.table, entry.row, entry.column);
}

function updateTableColumnGroup(table, index, insert) {
  let start = 0;
  for (const group of table.children) {
    if (group.localName !== 'colgroup') continue;
    const columns = [...group.children].filter(node => node.localName === 'col');
    for (const column of columns.length ? columns : [group]) {
      if (index >= start + column.span) {
        start += column.span;
        continue;
      }
      if (insert) {
        if (index === start && column !== group) column.before(table.ownerDocument.createElement('col'));
        else column.span++;
      } else if (column.span > 1) {
        column.span--;
      } else {
        column.remove();
        if (column !== group && !group.querySelector('col')) group.remove();
      }
      return;
    }
  }
}

function nearbyTableCell(table, row, column) {
  const updated = readTableGrid(table);
  const slots = updated?.slots[Math.min(row, updated.rows.length - 1)];
  return slots?.[Math.min(column, slots.length - 1)]?.cell || slots?.find(Boolean)?.cell ||
    [...table.rows].find(item => item.cells.length)?.cells[0];
}

function alignTableCells(grid, entry, axis, alignment) {
  const cells = axis === 'row' ? grid.slots[entry.row] : grid.slots.map(row => row[entry.column]);
  for (const span of new Set(cells)) {
    if (!span) continue;
    span.cell.style.setProperty('text-align', alignment, 'important');
    for (const block of span.cell.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, blockquote, li')) {
      if (block.closest('td, th') === span.cell) block.style.setProperty('text-align', alignment, 'important');
    }
  }
  return entry.cell;
}

function editHtmlTable(grid, cell, action, alignment) {
  const entry = grid?.origins.get(cell);
  if (!entry) return undefined;
  switch (action) {
    case 'row-before': return insertHtmlRow(grid, entry, false);
    case 'row-after': return insertHtmlRow(grid, entry, true);
    case 'row-delete': return deleteHtmlRow(grid, entry);
    case 'column-before': return insertHtmlColumn(grid, entry, false);
    case 'column-after': return insertHtmlColumn(grid, entry, true);
    case 'column-delete': return deleteHtmlColumn(grid, entry);
    case 'row-align': return alignTableCells(grid, entry, 'row', alignment);
    case 'column-align': return alignTableCells(grid, entry, 'column', alignment);
  }
}
