import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Test distance calculation and bearing formulas used in app.js
function distanceMeters(a, b) {
  const R = 6371000, toRad = x => x * Math.PI / 180;
  const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function bearingBetween(lat1, lng1, lat2, lng2) {
  const toRad = d => d * Math.PI / 180, toDeg = r => r * 180 / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function loadAppHarness() {
  const makeEl = () => {
    const classes = new Set();
    return {
      hidden: true,
      innerHTML: '',
      textContent: '',
      style: {},
      classList: {
        add: (...c) => c.forEach(x => classes.add(x)),
        remove: (...c) => c.forEach(x => classes.delete(x)),
        toggle: (c, force) => (force ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
        contains: (c) => classes.has(c)
      },
      appendChild() {},
      querySelector: () => makeEl(),
      querySelectorAll: () => []
    };
  };

  const elements = new Map([
    ['#routePanel', makeEl()],
    ['#toast', makeEl()]
  ]);
  const getEl = (sel) => {
    if (!elements.has(sel)) elements.set(sel, makeEl());
    return elements.get(sel);
  };

  const clearWatch = vi.fn();
  const watchPosition = vi.fn(() => 42);
  const store = new Map();
  const appCode = fs.readFileSync(path.resolve('app.js'), 'utf8');
  const context = {
    window: {},
    document: {
      title: '',
      head: { appendChild() {} },
      body: { appendChild() {}, style: {} },
      getElementById: (id) => getEl(`#${id}`),
      querySelector: (sel) => getEl(sel),
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      addEventListener: () => {}
    },
    navigator: { geolocation: { watchPosition, clearWatch, getCurrentPosition: vi.fn() } },
    localStorage: {
      getItem: (k) => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v))
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    L: {
      polyline: () => ({ addTo: () => ({ remove() {}, setLatLngs() {}, getBounds: () => ({}) }) }),
      marker: () => ({ addTo: () => ({ setLatLng() {}, getElement: () => null }) }),
      divIcon: () => ({}),
      circle: () => ({ addTo: () => ({ setLatLng: () => ({ setRadius() {} }) }) })
    },
    setTimeout,
    clearTimeout,
    console
  };
  vm.runInNewContext(`${appCode}\nthis.__app = app;`, context);
  const app = context.__app;
  app.map = {
    distance: (a, b) => distanceMeters(a, b),
    setView: vi.fn(),
    panTo: vi.fn(),
    fitBounds: vi.fn(),
    getBounds: () => ({ contains: () => true })
  };
  app.places = [
    { id: 'main', name: 'Main Block', building: 'Main Block', floor: 'Ground Floor', lat: 15.13955, lng: 76.92135 },
    { id: 'canteen', name: 'College Canteen', building: 'Canteen', floor: 'Ground Floor', lat: 15.13905, lng: 76.92115 }
  ];
  return { app, routePanel: getEl('#routePanel'), watchPosition, clearWatch };
}

describe('Campus Navigator Core Math Utilities', () => {
  it('calculates distance between two coordinates accurately', () => {
    const p1 = [15.1394, 76.9214];
    const p2 = [15.1404, 76.9214];
    const dist = distanceMeters(p1, p2);
    expect(dist).toBeGreaterThan(100);
    expect(dist).toBeLessThan(125);
  });

  it('calculates bearing between two coordinates', () => {
    const bearing = bearingBetween(15.1394, 76.9214, 15.1404, 76.9214);
    expect(bearing).toBeGreaterThanOrEqual(0);
    expect(bearing).toBeLessThan(360);
  });
});

describe('Campus Navigator Pause, Stop, and Arrival Behavior', () => {
  it('supports pausing and resuming active navigation without losing route progress', () => {
    const { app, routePanel, clearWatch } = loadAppHarness();
    const dest = app.places[0];
    app.navigationDestination = dest;
    app.navigationStarted = true;
    app.currentLocation = [15.1390, 76.9210];
    app.navigationRoute = {
      geometry: { type: 'LineString', coordinates: [[76.9210, 15.1390], [76.92135, 15.13955]] }
    };
    app.navigationSteps = [
      { maneuver: { type: 'depart', modifier: 'straight', location: [76.9210, 15.1390] } },
      { maneuver: { type: 'arrive', modifier: 'straight', location: [76.92135, 15.13955] } }
    ];
    app.navigationWatchId = 42;

    app.updateNavigationInstruction();
    expect(routePanel.innerHTML).toContain('pauseNavigation()');
    expect(routePanel.innerHTML).toContain('stopNavigation(false)');

    app.pauseNavigation();
    expect(clearWatch).toHaveBeenCalledWith(42);
    expect(app.navigationPaused).toBe(true);
    expect(app.navigationStarted).toBe(false);
    expect(app.navigationRoute).not.toBeNull();
    expect(routePanel.hidden).toBe(false);
    expect(routePanel.classList.contains('nav-paused')).toBe(true);
    expect(routePanel.innerHTML).toContain('resumeNavigation()');

    app.resumeNavigation();
    expect(app.navigationPaused).toBe(false);
    expect(app.navigationStarted).toBe(true);
    expect(routePanel.classList.contains('nav-paused')).toBe(false);
    expect(routePanel.innerHTML).toContain('pauseNavigation()');
  });

  it('keeps the Start Navigation panel open on Stop and hides only on Close', () => {
    const { app, routePanel } = loadAppHarness();
    app.navigationDestination = app.places[0];
    app.navigationStarted = true;

    app.stopNavigation(false);
    expect(app.navigationStarted).toBe(false);
    expect(routePanel.hidden).toBe(false);
    expect(routePanel.innerHTML).toContain('startNavigation(app.navigationDestination)');

    app.stopNavigation(true);
    expect(routePanel.hidden).toBe(true);
  });

  it('opens matching indoor map on arrival or switches to indoor maps when another map exists', () => {
    const { app, routePanel } = loadAppHarness();
    app.indoorMaps = [
      { id: 'im1', building: 'Main Block', floor: 'Ground Floor', image: 'data:image/png;base64,AA==' }
    ];
    app.openIndoorGuide = vi.fn();
    app.openIndoorMapsForUsers = vi.fn();

    // Destination with matching building indoor map
    app.navigationDestination = { ...app.places[0] };
    app.reachedDestination(4);
    expect(app.openIndoorGuide).toHaveBeenCalledWith('Main Block', 'Ground Floor', app.navigationDestination);
    expect(app.openIndoorMapsForUsers).not.toHaveBeenCalled();
    expect(routePanel.classList.contains('nav-arrived')).toBe(true);

    // Destination without its own indoor map falls back to switching to indoor maps
    app.openIndoorGuide.mockClear();
    app.navigationDestination = { ...app.places[1] };
    app.reachedDestination(4);
    expect(app.openIndoorGuide).not.toHaveBeenCalled();
    expect(app.openIndoorMapsForUsers).toHaveBeenCalledTimes(1);
  });

  it('opens indoor guide preview above Indoor Map Manager modal', () => {
    const { app } = loadAppHarness();
    const appended = [];
    const origAppend = app;
    expect(origAppend).toBeDefined();

    // Load a separate harness that records appended modals
    const store = new Map();
    const makeEl = () => {
      const classes = new Set();
      return {
        hidden: false,
        innerHTML: '',
        textContent: '',
        style: { cssText: '' },
        dataset: {},
        classList: {
          add: (...c) => c.forEach(x => classes.add(x)),
          remove: (...c) => c.forEach(x => classes.delete(x)),
          toggle: (c, force) => (force ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
          contains: (c) => classes.has(c)
        },
        appendChild(el) { appended.push(el); },
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        closest: () => null,
        addEventListener() {},
        remove() {}
      };
    };
    const appCode = fs.readFileSync(path.resolve('app.js'), 'utf8');
    const context = {
      window: {},
      document: {
        title: '',
        head: { appendChild() {} },
        body: { appendChild: (el) => appended.push(el), style: {} },
        getElementById: () => null,
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: () => makeEl(),
        addEventListener: () => {}
      },
      navigator: { geolocation: { watchPosition: vi.fn(), clearWatch: vi.fn() } },
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      L: {},
      setTimeout,
      clearTimeout,
      console
    };
    vm.runInNewContext(`${appCode}\nthis.__app = app;`, context);
    const localApp = context.__app;
    localApp.indoorMaps = [
      { id: 'im1', building: 'Main Block', floor: 'Ground Floor', image: 'data:image/png;base64,AA==' }
    ];
    localApp.openIndoorMapManager();
    localApp.openIndoorGuide('Main Block', 'Ground Floor');

    const managerModal = appended.find(m => m.id === 'indoorManagerModal');
    const previewModal = appended[appended.length - 1];
    const managerZ = Number((managerModal.style.cssText.match(/z-index:\s*(\d+)/i) || [])[1] || 0);
    const previewZ = Number(previewModal.style.zIndex || 0);
    expect(managerZ).toBe(3100);
    expect(previewZ).toBeGreaterThan(managerZ);
  });
});
