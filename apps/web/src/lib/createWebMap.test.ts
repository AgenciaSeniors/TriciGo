import { beforeEach, describe, expect, it, vi } from 'vitest';

const gl = vi.hoisted(() => ({
  supported: vi.fn(),
  initialize: vi.fn(),
  handlers: new Map<string, (event: { error: Error }) => void>(),
  controls: [] as [unknown, string | undefined][],
}));

vi.mock('mapbox-gl', () => {
  class FakeMap {
    constructor(options: unknown) { gl.initialize(options); }
    on(event: string, handler: (event: { error: Error }) => void) { gl.handlers.set(event, handler); }
    off(event: string) { gl.handlers.delete(event); }
    addControl(control: unknown, position?: string) { gl.controls.push([control, position]); }
  }
  class AttributionControl { constructor(public options: unknown) {} }
  return { default: { supported: gl.supported, Map: FakeMap, AttributionControl } };
});

import { createWebMap } from './createWebMap';

const options = { container: 'map' };

beforeEach(() => {
  gl.supported.mockReset().mockReturnValue(true);
  gl.initialize.mockReset();
  gl.handlers.clear();
  gl.controls.length = 0;
});

describe('createWebMap', () => {
  it('shows the Mapbox logo and one compact attribution, whatever the page asks for (TG-8)', () => {
    createWebMap({ ...options, logoPosition: 'top-right', attributionControl: true }, vi.fn());
    expect(gl.initialize).toHaveBeenCalledWith(expect.objectContaining({ container: 'map', logoPosition: 'bottom-left' }));
    // Only our compact control: the default one (always bottom-right) is turned off.
    expect((gl.initialize.mock.calls[0]![0] as { attributionControl?: boolean }).attributionControl).toBe(false);
    expect(gl.controls).toEqual([[expect.objectContaining({ options: { compact: true } }), 'bottom-right']]);
  });

  it('skips construction when the support check fails', () => {
    const unavailable = vi.fn();
    gl.supported.mockReturnValue(false);
    expect(createWebMap(options, unavailable)).toBeUndefined();
    expect(unavailable).toHaveBeenCalledOnce();
    expect(gl.initialize).not.toHaveBeenCalled();
  });

  it('reports a map that throws during construction as unavailable', () => {
    const unavailable = vi.fn();
    gl.initialize.mockImplementation(() => { throw new Error('Failed to initialize WebGL'); });
    expect(createWebMap(options, unavailable)).toBeUndefined();
    expect(gl.initialize).toHaveBeenCalledWith(expect.objectContaining(options));
    expect(unavailable).toHaveBeenCalledOnce();
  });

  it('reports a WebGL error during startup and detaches its listeners on cleanup', () => {
    const unavailable = vi.fn();
    const reportError = vi.fn();
    const created = createWebMap(options, unavailable, reportError);
    gl.handlers.get('error')?.({ error: new Error('Error creating WebGL2 context') });
    expect(unavailable).toHaveBeenCalledOnce();
    expect(reportError).not.toHaveBeenCalled();
    created?.stopWatching();
    expect(gl.handlers.size).toBe(0);
  });

  it('reports style errors and post-load WebGL errors without replacing the map', () => {
    const unavailable = vi.fn();
    const reportError = vi.fn();
    const styleError = new Error('Style request failed');
    const runtimeError = new Error('WebGL context lost');
    expect(createWebMap(options, unavailable, reportError)?.map).toBeDefined();
    gl.handlers.get('error')?.({ error: styleError });
    gl.handlers.get('load')?.({ error: runtimeError });
    gl.handlers.get('error')?.({ error: runtimeError });
    expect(reportError.mock.calls).toEqual([[styleError], [runtimeError]]);
    expect(unavailable).not.toHaveBeenCalled();
  });
});
