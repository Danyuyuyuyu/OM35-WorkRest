/* Per-person, in-memory mark history. Rows are immutable strings, so a
   shallow copy of a month's array is sufficient even for a long drag. */
const histories = new WeakMap();
const limit = 100;

export function rememberMarks(person) {
  const h = histories.get(person) || { undo: [], redo: [] };
  h.undo.push(person.marks.slice());
  if (h.undo.length > limit) h.undo.shift();
  h.redo.length = 0;
  histories.set(person, h);
}

export function canRestore(person, direction) {
  return !!histories.get(person)?.[direction].length;
}

export function restoreMarks(person, direction) {
  if (!canRestore(person, direction)) return false;
  const h = histories.get(person);
  h[direction === 'undo' ? 'redo' : 'undo'].push(person.marks);
  person.marks = h[direction].pop();
  return true;
}
