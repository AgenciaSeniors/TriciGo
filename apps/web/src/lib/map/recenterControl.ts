// ============================================================
// "Centrar" (TG-8): the map follows the ride until the rider moves it; this
// button gives the camera back. It is there only while the map does not follow.
// ============================================================

import type mapboxgl from 'mapbox-gl';

const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
  + '<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>';

export class RecenterControl implements mapboxgl.IControl {
  private readonly el = document.createElement('div');
  private readonly button = document.createElement('button');

  constructor(onRecenter: () => void) {
    this.el.className = 'mapboxgl-ctrl mapboxgl-ctrl-group map-recenter';
    this.el.hidden = true;
    this.button.type = 'button';
    this.button.innerHTML = ICON;
    this.button.addEventListener('click', onRecenter);
    this.el.appendChild(this.button);
  }

  onAdd(): HTMLElement {
    return this.el;
  }

  onRemove(): void {
    this.el.remove();
  }

  setLabel(label: string): void {
    this.button.setAttribute('aria-label', label);
    this.button.title = label;
  }

  show(visible: boolean): void {
    this.el.hidden = !visible;
  }
}
