import { resolveModifierAction } from '../interaction/modifierAction.js';

export class ModifierIndicator {
  constructor(element, main, details, win = window) {
    this.element = element;
    this.main = main;
    this.details = details;
    this.win = win;
    this.current = null;
    this.flashTimer = null;
    this.onKey = event => this.update(event);
    this.onBlur = () => this.clear();
    this.onVisibility = () => {
      if (win.document.hidden) this.clear();
    };
    this.onResize = () => this.position();
    win.addEventListener('keydown', this.onKey);
    win.addEventListener('keyup', this.onKey);
    win.addEventListener('blur', this.onBlur);
    win.addEventListener('resize', this.onResize);
    win.document.addEventListener('visibilitychange', this.onVisibility);
    this.mutationObserver = new win.MutationObserver(this.onResize);
    this.mutationObserver.observe(details, { attributes: true, attributeFilter: ['class', 'style'] });
    this.resizeObserver = new win.ResizeObserver(this.onResize);
    this.resizeObserver.observe(main);
    this.resizeObserver.observe(details);
    this.position();
  }

  position() {
    const main = this.main.getBoundingClientRect();
    const panel = this.details.getBoundingClientRect();
    const visible = this.win.getComputedStyle(this.details).display !== 'none';
    const right = visible ? Math.max(12, main.right - panel.left + 12) : 12;
    this.element.style.right = `${right}px`;
    this.element.style.maxWidth = `${Math.max(0, main.width - right - 12)}px`;
  }

  update(event) {
    const resolved = resolveModifierAction(event);
    if (!resolved) {
      this.clear();
      return;
    }
    this.current = resolved;
    this.element.textContent = resolved.label;
    this.element.classList.add('is-visible');
  }

  flash(event) {
    const resolved = resolveModifierAction(event);
    if (!resolved || !this.current || resolved.label !== this.current.label) return;
    this.win.clearTimeout(this.flashTimer);
    this.element.classList.remove('is-flashing');
    void this.element.offsetWidth;
    this.element.classList.add('is-flashing');
    this.flashTimer = this.win.setTimeout(() => {
      this.element.classList.remove('is-flashing');
    }, 50);
  }

  clear() {
    this.current = null;
    this.win.clearTimeout(this.flashTimer);
    this.element.classList.remove('is-visible', 'is-flashing');
  }
}
