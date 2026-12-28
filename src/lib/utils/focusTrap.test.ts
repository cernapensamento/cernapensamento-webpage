// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { getFocusableElements, trapDialogTabKey } from './focusTrap';

describe('focusTrap utilities', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('getFocusableElements returns enabled visible focusables while excluding hidden inputs, disabled controls, aria-hidden elements, and tabindex="-1"', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <input type="hidden" name="token" value="abc" />
      <button id="first">First</button>
      <button id="disabled-btn" disabled>Disabled</button>
      <a id="link" href="/test">Link</a>
      <button id="aria-hidden-btn" aria-hidden="true">Hidden</button>
      <input id="text-input" type="text" />
      <div id="non-tabbable" tabindex="-1">Non-tabbable</div>
      <div id="custom-tabbable" tabindex="0">Custom</div>
      <select id="select"><option>One</option></select>
      <textarea id="textarea"></textarea>
    `;
    document.body.appendChild(container);

    const ids = getFocusableElements(container).map((el) => el.id);
    expect(ids).toEqual(['first', 'link', 'text-input', 'custom-tabbable', 'select', 'textarea']);
  });

  it('focuses container and prevents default when there are zero focusable descendants', () => {
    const container = document.createElement('div');
    container.tabIndex = -1;
    container.innerHTML = '<input type="hidden" /><button disabled>Disabled</button>';
    document.body.appendChild(container);

    const preventDefault = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault }, container);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(container);
  });

  it('wraps Tab from last to first and Shift+Tab from first to last without intercepting middle elements', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <button id="first">First</button>
      <button id="middle">Middle</button>
      <button id="last">Last</button>
    `;
    document.body.appendChild(container);

    const first = container.querySelector<HTMLElement>('#first')!;
    const middle = container.querySelector<HTMLElement>('#middle')!;
    const last = container.querySelector<HTMLElement>('#last')!;

    // Tab on middle does nothing
    middle.focus();
    const middlePrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault: middlePrevent }, container);
    expect(middlePrevent).not.toHaveBeenCalled();

    // Tab on last wraps to first
    last.focus();
    const lastPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault: lastPrevent }, container);
    expect(lastPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(first);

    // Shift+Tab on first wraps to last
    first.focus();
    const firstPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: true, preventDefault: firstPrevent }, container);
    expect(firstPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(last);
  });

  it('wraps cleanly when activeElement is outside the container or on a non-focusable node inside it', () => {
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    const container = document.createElement('div');
    container.tabIndex = -1;
    container.innerHTML = `
      <button id="first">First</button>
      <button id="last">Last</button>
    `;
    document.body.appendChild(outside);
    document.body.appendChild(container);

    const first = container.querySelector<HTMLElement>('#first')!;
    const last = container.querySelector<HTMLElement>('#last')!;

    // Outside container + Tab -> first
    outside.focus();
    const outTabPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault: outTabPrevent }, container);
    expect(outTabPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(first);

    // Outside container + Shift+Tab -> last
    outside.focus();
    const outShiftPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: true, preventDefault: outShiftPrevent }, container);
    expect(outShiftPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(last);

    // Container itself (tabindex="-1", not in focusables) + Tab -> first
    container.focus();
    const selfTabPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault: selfTabPrevent }, container);
    expect(selfTabPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(first);

    // Container itself + Shift+Tab -> last
    container.focus();
    const selfShiftPrevent = vi.fn();
    trapDialogTabKey({ key: 'Tab', shiftKey: true, preventDefault: selfShiftPrevent }, container);
    expect(selfShiftPrevent).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(last);
  });

  it('ignores non-Tab keys and null containers', () => {
    const container = document.createElement('div');
    container.innerHTML = '<button>Only</button>';
    document.body.appendChild(container);

    const preventDefault = vi.fn();
    trapDialogTabKey({ key: 'Enter', shiftKey: false, preventDefault }, container);
    trapDialogTabKey({ key: 'Tab', shiftKey: false, preventDefault }, null);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
