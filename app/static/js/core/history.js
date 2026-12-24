// A cross-crew move is one edit. Both stacks point at the same snapshot so
// undoing from either grid restores both people without overwriting later edits.
const histories = new WeakMap();
const limit = 100;
function history(person) {
  if (!histories.has(person)) histories.set(person,{ undo: [], redo: [] });
  return histories.get(person);
}

function snapshot(person) {
  // Rows are immutable strings. Remarks and events are replaced on edit.
  return { marks: person.marks.slice(), remarks: person.remarks, events: person.events };
}

export function rememberMarks(...people) {
  const step = new Map(people.map(person => [person,snapshot(person)]));
  for (const person of step.keys()) {
    const h = history(person);
    h.undo.push(step);
    if (h.undo.length > limit) h.undo.shift();
    h.redo.length = 0;
  }
}

export function canRestore(person, direction) {
  const step = histories.get(person)?.[direction].at(-1);
  return !!step && [...step.keys()].every(p => history(p)[direction].at(-1) === step);
}

export function restoreMarks(person, direction, accept) {
  if (!canRestore(person, direction)) return false;
  const step = history(person)[direction].at(-1);
  if (!accept(step)) return false;
  const opposite = direction === 'undo' ? 'redo' : 'undo';
  for (const [p,previous] of step) {
    const h = history(p);
    h[direction].pop();
    h[opposite].push(step);
    step.set(p,snapshot(p));
    Object.assign(p,previous);
  }
  return true;
}
