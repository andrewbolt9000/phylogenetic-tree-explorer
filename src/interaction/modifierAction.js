export function resolveModifierAction(event = {}) {
  if (event.metaKey) {
    return { action: 'command', label: 'Command - Expand one level / collapse' };
  }
  if (event.ctrlKey) {
    return { action: 'command', label: 'Ctrl - Expand one level / collapse' };
  }
  if (event.shiftKey) {
    return { action: 'shift', label: 'Shift - Expand subtree / collapse' };
  }
  if (event.altKey) {
    return { action: 'alt', label: 'Alt - Minimize / sample (non-root)' };
  }
  return null;
}
