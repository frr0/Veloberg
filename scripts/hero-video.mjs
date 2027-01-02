// Records the promo video of the landing page and the README from the real app in
// demo mode (#371). Needs ffmpeg and a Chromium (the Playwright one, or set
// CHROMIUM_PATH); run `npm install` first. The map tiles need the network.
//
//   node scripts/hero-video.mjs             record and write docs/media/
//   node scripts/hero-video.mjs today city  record only those clips (to try them)
//
// HERO_WORK=<dir> keeps the frames there: record some clips again and, once the
// directory holds all of them, the video is rebuilt. HERO_DRAFT=1 films at 10 fps
// and low resolution and writes the result in the work directory only.
//
// Nothing is filmed in real time: the page runs on a fake clock that is stepped
// one frame at a time, with one screenshot per frame, so motion stays smooth
// however slow the machine is.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/media');
const PORT = 5197;
const URL_APP = `http://localhost:${PORT}/`;
const DRAFT = Boolean(process.env.HERO_DRAFT);
const FPS = DRAFT ? 10 : 30;
const FADE = DRAFT ? 0.1 : 4 / 30;
const SIZE = { width: 1440, height: 900 };
const SCALE = DRAFT ? 0.67 : 1.5;
const PHONE = { width: 390, height: 844 };
const JOBS = 3;
const PAGE_BG = '#090a0e';

const only = process.argv.slice(2);
let work;

// --- Demo data ----------------------------------------------------------------

// A season of 181 days ending today, as weekly training loads: build blocks with
// a recovery week each, a taper and a peak, a break, and a new build. The app
// computes fitness, fatigue and form from these loads with its own formulas.
const WEEKS = [
  440, 520, 600, 400, 580, 660, 740, 460, 640, 730, 820, 460, 690,
  770, 860, 500, 720, 780, 520, 440, 420, 560, 680, 740, 500, 640,
];
const WEEK_SHAPE = [0, 1.15, 0.8, 1.25, 0.25, 1.8, 1.25];
const DAYS = 181;

/** Replacements in src/services/intervals/mockData.ts, on the recording server only. */
const MOCK_EDITS = [
  ['for (let i = 30; i >= 0; i--) {', `for (let i = ${DAYS - 1}; i >= 0; i--) {`],
  ['let ctl = 78.0;', 'let ctl = 58;'],
  ['let atl = 82.0;', 'let atl = 56;'],
  [
    /const dailyLoad = isWeekend \?[^\n]*;/,
    `const dailyLoad = ${JSON.stringify(WEEKS)}[Math.floor((${DAYS - 1} - i) / 7)] * ${JSON.stringify(WEEK_SHAPE)}[(${DAYS - 1} - i) % 7] / ${WEEK_SHAPE.reduce((a, b) => a + b)};`,
  ],
  [/\(30 - i\) \/ 30/g, `(${DAYS - 1} - i) / ${DAYS - 1}`],
];

const demoSeason = {
  name: 'hero-demo-season',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/services/intervals/mockData.ts')) return null;
    let out = code;
    for (const [from, to] of MOCK_EDITS) {
      const next = out.replace(from, () => to);
      if (next === out) throw new Error(`hero-video: mockData.ts no longer matches ${from}`);
      out = next;
    }
    return { code: out, map: null };
  },
};

// --- Dev server ---------------------------------------------------------------

async function startServer() {
  // Empty Supabase settings (they win over any .env file) show the demo button.
  process.env.VITE_SUPABASE_URL = '';
  process.env.VITE_SUPABASE_ANON_KEY = '';
  const server = await createServer({
    root: ROOT,
    plugins: [demoSeason],
    logLevel: 'error',
    server: { port: PORT, strictPort: true },
  });
  await server.listen();
  try {
    // Fail now, not with a blank page, if the demo data module changed.
    await server.transformRequest('/src/services/intervals/mockData.ts');
  } catch (e) {
    await server.close();
    throw e;
  }
  return server;
}

// --- Page helpers -------------------------------------------------------------

const wait = (page, ms) => page.waitForTimeout(ms);
const ease = (t) => t * t * (3 - 2 * t);
const clamp = (t) => Math.min(1, Math.max(0, t));

/** Runs in every page: seeded randomness, dark settings, the pointer of the video. */
function initPage({ touch }) {
  let seed = 7;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  localStorage.setItem('velopulse_theme', 'dark');
  localStorage.setItem('velopulse_road_quality', 'normal');
  localStorage.setItem('velopulse_road_theme', 'day');
  localStorage.setItem('velopulse_ride_view_mode', 'road');
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    // The simulator pill would say the numbers are not from a real trainer.
    style.textContent =
      'button[title="Stop the virtual simulator"]{display:none!important} .bg-purple-950\\/70{display:none!important} *{caret-color:transparent} .leaflet-control-attribution{margin:0 10px 8px 0!important}';
    document.head.append(style);
  });
  window.__pointer = (x, y, press, visible) => {
    let el = document.getElementById('hero-pointer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'hero-pointer';
      el.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none';
      el.innerHTML = touch
        ? '<div style="position:absolute;left:-22px;top:-22px;width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,.4);border:2px solid rgba(255,255,255,.85)"></div>'
        : '<div style="position:absolute;left:-20px;top:-20px;width:38px;height:38px;border-radius:50%;border:2px solid #fff"></div>' +
          '<svg width="24" height="28" viewBox="0 0 24 28" style="position:absolute;left:-3px;top:-2px;transform-origin:3px 2px"><path d="M3 2v21l5.5-5 3.5 8 4-1.8-3.5-7.7H20z" fill="#fff" stroke="#000" stroke-width="1.5"/></svg>';
      document.body.append(el);
    }
    el.style.display = visible ? '' : 'none';
    el.style.transform = `translate(${x}px,${y}px)`;
    const ring = el.firstElementChild;
    if (touch) ring.style.transform = `scale(${1 - 0.3 * press})`;
    else {
      ring.style.opacity = String(press);
      ring.style.transform = `scale(${1.25 - 0.6 * press})`;
      el.lastElementChild.style.transform = `scale(${1 - 0.18 * press})`;
    }
  };
}

async function openDemo(browser, { phone = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? PHONE : SIZE,
    deviceScaleFactor: phone ? (DRAFT ? 1 : 2) : SCALE,
    isMobile: phone,
    hasTouch: phone,
    userAgent: phone
      ? 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
      : undefined,
    locale: 'en-US',
    colorScheme: 'dark',
  });
  await context.addInitScript(initPage, { touch: phone });
  const page = await context.newPage();
  page.touch = phone;
  page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
  await page.clock.install();
  await page.goto(URL_APP);
  const demo = page.getByRole('button', { name: /try the demo/i });
  await demo.click();
  await demo.waitFor({ state: 'hidden' });
  await wait(page, 1500);
  return page;
}

// The phone layout has shorter names for the tabs.
const navButton = (page, name) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: page.touch && name === 'Fitness & Form' ? 'Fitness' : name })
    .first();

async function openTab(page, name) {
  await navButton(page, name).click();
  await page.evaluate(() => {
    document.querySelectorAll('*').forEach((el) => el.scrollTop && (el.scrollTop = 0));
    window.scrollTo(0, 0);
  });
  if (!page.touch) await page.mouse.move(2, 450);
  await wait(page, 2000);
}

/** Every map tile on screen has arrived. */
async function tilesReady(page) {
  for (let i = 0; i < 200; i++) {
    const ready = await page.evaluate(() =>
      [...document.querySelectorAll('img.leaflet-tile')].every((img) => img.complete && img.naturalWidth > 0)
    );
    if (ready) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Map tiles did not load');
}

/** Stops the clock: from here on time moves only with `step`. */
async function freeze(page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 500));
}

/** Advances the page by one video frame, CSS animations and transitions included. */
async function step(page, ms) {
  await page.clock.runFor(ms);
  await page.evaluate((dt) => {
    for (const a of document.getAnimations()) {
      // A new one starts from its beginning, whatever real time has passed.
      a.__t = (a.__t ?? 0) + dt;
      a.pause();
      a.currentTime = a.__t;
    }
  }, ms);
}

/**
 * The pointer of a clip. `clicks` are {at, on, then?}: the pointer travels to the
 * element `on` (a locator, or a function giving a point) and clicks it at `at`
 * seconds; {at, until, from, to} drags across an element.
 */
function pointer(page, clicks, start) {
  let pos = start ?? (page.touch ? { x: 300, y: 600 } : { x: 900, y: 620 });
  let move = null;
  const point = async (target) => {
    if (typeof target === 'function') return target();
    const box = await target.boundingBox({ timeout: 5000 });
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const travel = page.touch ? 0.18 : 0.38;
  return async (t) => {
    const c = clicks[0];
    let press = 0;
    let visible = !page.touch;
    if (c) {
      if (!move && t >= c.at - travel - 1e-6) move = { from: pos, to: await point(c.on), t0: t, down: false };
      if (move) {
        const p = ease(clamp((t - move.t0) / Math.max(0.05, c.at - move.t0)));
        pos = { x: move.from.x + (move.to.x - move.from.x) * p, y: move.from.y + (move.to.y - move.from.y) * p };
        visible = true;
        if (page.touch) pos = move.to;
        if (t >= c.at - 1e-6) {
          press = 1;
          if (!move.down) {
            move.down = true;
            if (page.touch) await page.touchscreen.tap(pos.x, pos.y);
            else {
              await page.mouse.move(pos.x, pos.y);
              await page.mouse.down();
              if (!c.dragTo) await page.mouse.up();
            }
          }
          if (c.dragTo) {
            const end = await point(c.dragTo);
            const d = ease(clamp((t - c.at) / (c.until - c.at)));
            pos = { x: move.to.x + (end.x - move.to.x) * d, y: move.to.y + (end.y - move.to.y) * d };
            await page.mouse.move(pos.x, pos.y, { steps: 3 });
            if (t >= c.until - 1e-6) {
              await page.mouse.up();
              clicks.shift();
              move = null;
            }
          } else if (t >= c.at + 0.16) {
            clicks.shift();
            move = null;
          }
        }
      }
    }
    await page.evaluate(([x, y, k, v]) => window.__pointer(x, y, k, v), [pos.x, pos.y, press, visible]);
  };
}

/**
 * Films `seconds` of one page, or of several at once (phones side by side).
 * `each(t)` runs before every frame, t in seconds.
 */
async function film(pages, name, seconds, each) {
  const list = [pages].flat();
  const dirs = list.map((_, i) => join(work, list.length > 1 ? `${name}.${i}` : name));
  dirs.forEach((dir) => mkdirSync(dir, { recursive: true }));
  const frames = Math.round(seconds * FPS);
  let clock = 0;
  for (let i = 0; i < frames; i++) {
    if (each) await each(i / FPS);
    const next = Math.round(((i + 1) * 1000) / FPS);
    for (const [n, page] of list.entries()) {
      await step(page, next - clock);
      await tilesReady(page);
      await page.screenshot({ path: join(dirs[n], frameName(i)), type: 'jpeg', quality: 95 });
    }
    clock = next;
  }
  return { dirs, frames };
}

const frameName = (i) => `${String(i).padStart(4, '0')}.jpg`;

/** Lays the screens of several phones side by side on the page background. */
async function compose(browser, name, { dirs, frames }) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: SCALE });
  const page = await context.newPage();
  const h = 830;
  const w = Math.round((h * PHONE.width) / PHONE.height);
  await page.setContent(
    `<body style="margin:0;background:${PAGE_BG};height:${SIZE.height}px;display:flex;align-items:center;justify-content:center;gap:58px">` +
      dirs
        .map(
          () =>
            `<div style="padding:9px;border:2px solid #3a3e4a;border-radius:52px;background:#000"><img style="display:block;width:${w}px;height:${h}px;border-radius:42px"></div>`
        )
        .join('')
  );
  const out = join(work, name);
  mkdirSync(out, { recursive: true });
  const { readFile } = await import('node:fs/promises');
  for (let i = 0; i < frames; i++) {
    const srcs = await Promise.all(
      dirs.map(async (dir) => `data:image/jpeg;base64,${(await readFile(join(dir, frameName(i)))).toString('base64')}`)
    );
    await page.evaluate(
      (list) =>
        Promise.all(
          [...document.images].map((img, n) => {
            img.src = list[n];
            return img.decode();
          })
        ),
      srcs
    );
    await page.screenshot({ path: join(out, frameName(i)), type: 'jpeg', quality: 95 });
  }
  dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  await context.close();
}

/** Finds the scrolling element that holds `locator`, and returns how to move it. */
async function scroller(locator, offset = 90) {
  const id = `s${Math.round(offset)}-${(scroller.n = (scroller.n ?? 0) + 1)}`;
  const target = await locator.evaluate(
    (el, [off, key]) => {
      let box = el.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) {
        box = box.parentElement;
      }
      const root = box ?? document.scrollingElement;
      root.setAttribute('data-hero-scroll', key);
      const top = box ? box.getBoundingClientRect().top : 0;
      return Math.max(0, root.scrollTop + el.getBoundingClientRect().top - top - off);
    },
    [offset, id]
  );
  const to = (y) =>
    locator.page().evaluate(
      ([v, key]) => {
        const el = document.querySelector(`[data-hero-scroll="${key}"]`) ?? document.scrollingElement;
        el.scrollTop = v;
      },
      [y, id]
    );
  return { target, to };
}

// --- Scenes -------------------------------------------------------------------

/** Puts the studio of `page` on a world, riding with the simulator, frozen. */
async function ride(page, { world, workout, settle }) {
  await openTab(page, 'Ride');
  // The phone layout has no 3D road: it keeps the default workout.
  if (!page.touch) {
    await page.getByRole('combobox', { name: 'World' }).selectOption(world);
    await page.getByRole('button', { name: 'Workout', exact: true }).click();
    const dialog = page.locator('div.fixed.inset-0').last();
    if (workout) await dialog.getByText(workout).first().click();
    else await dialog.getByText('Free Ride', { exact: true }).click();
    await wait(page, 800);
  }

  // The Simulate button is for the admin only: start the same simulator on the
  // manager the app gave to the studio.
  await page.evaluate(() => {
    const el = document.querySelector('main button');
    let fiber = el[Object.keys(el).find((k) => k.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.bluetoothManager) fiber = fiber.return;
    fiber.memoizedProps.bluetoothManager.startSimulation();
  });
  await page.getByRole('button', { name: page.touch ? 'START WORKOUT' : 'START', exact: true }).click();
  // Skip the warm-up: the first work interval has better numbers.
  if (workout || page.touch) await page.locator('button:has(svg.lucide-skip-forward)').first().click();
  if (!page.touch) await page.mouse.move(2, 450);
  await freeze(page);
  // Let power, speed and heart rate settle and find a lively spot on the road.
  await page.clock.runFor(settle * 1000);
}

const studio = (world, seconds, settle, workout) => async (browser, name) => {
  const page = await openDemo(browser);
  await ride(page, { world, workout, settle });
  await film(page, name, seconds);
};

const ACTIVITY = 'Valpolicella Hills Endurance Loop';

async function openActivity(page) {
  await openTab(page, 'Activities');
  await page.getByText(ACTIVITY).first().click();
  await page.locator('.leaflet-container').first().waitFor();
  await wait(page, 3000);
  await tilesReady(page);
}

/** The Fitness page showing only the given chart. */
async function openChart(page, id) {
  await openTab(page, 'Fitness & Form');
  await page.getByRole('button', { name: 'All charts' }).click();
  await page
    .getByRole('menuitemcheckbox', { name: id, exact: true })
    .locator('xpath=..')
    .getByRole('button', { name: 'Only' })
    .click();
  await wait(page, 2500);
}

/** Saves two stretches on the demo ride, and lets the app find their passes. */
async function saveStretches(page) {
  await page.evaluate(async () => {
    const sections = await import('/src/services/savedSections.ts');
    const { decodePolyline } = await import('/src/utils/polyline.ts');
    const { distanceMeters } = await import('/src/utils/sectionMatching.ts');
    const data = await import('/src/services/intervals/mockData.ts');
    const route = decodePolyline(data.DEMO_OUTDOOR_POLYLINE);
    for (const [name, from, to] of [
      ['Valley road sprint', 0.05, 0.2],
      ['Long climb to the ridge', 0.52, 0.72],
    ]) {
      const points = route.slice(Math.floor(route.length * from), Math.floor(route.length * to));
      let distanceM = 0;
      for (let i = 1; i < points.length; i++) distanceM += distanceMeters(points[i - 1], points[i]);
      await sections.createSection(
        { kind: 'device' },
        { name, sport: 'ride', points, distanceM, sourceActivityId: 'act_100' }
      );
    }
  });
}

async function openStretches(page) {
  await saveStretches(page);
  await openTab(page, 'Fitness & Form');
  await page.getByRole('tab', { name: 'Stretches' }).click();
  const first = page.getByRole('button', { name: /Long climb to the ridge/ });
  await first.waitFor();
  // Search the passes once, so the list opens at once while filming.
  await first.click();
  await wait(page, 5000);
  await first.click();
  await wait(page, 800);
  return first;
}

// In the order of the video; each is recorded on its own.
const SCENES = {
  alps: studio('alps', 3.2, 55),

  today: async (browser, name) => {
    const page = await openDemo(browser);
    await openTab(page, 'Fitness & Form');
    await freeze(page);
    await navButton(page, 'Today').dispatchEvent('click');
    await page.clock.runFor(100);
    const s = await scroller(page.getByText('Daily Recovery & Readiness'), 110);
    await s.to(0);
    await film(page, name, 1.7, (t) => s.to(300 * ease(clamp((t - 0.6) / 0.9))));
  },

  period: async (browser, name) => {
    const page = await openDemo(browser);
    await openTab(page, 'Fitness & Form');
    const pill = (label) => page.getByRole('button', { name: label, exact: true }).first();
    await freeze(page);
    await page.clock.runFor(1000);
    await film(page, name, 2.2, pointer(page, [{ at: 0.45, on: pill('30D') }, { at: 1.4, on: pill('90D') }]));
  },

  phoneTabs: async (browser, name) => {
    const pages = [];
    for (let i = 0; i < 3; i++) pages.push(await openDemo(browser, { phone: true }));
    const [left, middle, right] = pages;
    await openTab(left, 'Today');
    await openTab(middle, 'Today');
    await openTab(right, 'Activities');
    for (const page of pages) await freeze(page);
    const s = await scroller(left.getByText('Daily Recovery & Readiness'), 90);
    await s.to(0);
    const tap = pointer(middle, [
      { at: 0.7, on: navButton(middle, /Fitness/) },
      { at: 2.3, on: middle.getByRole('button', { name: '90D', exact: true }).first() },
    ]);
    const shot = await film(pages, name, 3.7, async (t) => {
      await s.to(620 * ease(clamp((t - 0.3) / 3)));
      await tap(t);
    });
    await compose(browser, name, shot);
  },

  cross: studio('cross', 3, 40, 'Sweet Spot Progression'),

  menu: async (browser, name) => {
    const page = await openDemo(browser);
    await openTab(page, 'Fitness & Form');
    const hrvOnly = page
      .getByRole('menuitemcheckbox', { name: 'HRV Recovery', exact: true })
      .locator('xpath=..')
      .getByRole('button', { name: 'Only' });
    await freeze(page);
    await film(
      page,
      name,
      4,
      pointer(page, [
        { at: 0.5, on: page.getByRole('button', { name: 'All charts' }) },
        { at: 1.6, on: hrvOnly },
        { at: 2.9, on: page.getByRole('button', { name: '30D', exact: true }).first() },
      ])
    );
  },

  curve: async (browser, name) => {
    const page = await openDemo(browser);
    await openChart(page, 'Power Curve');
    const pill = (label) => page.getByRole('button', { name: label, exact: true }).first();
    await freeze(page);
    await film(page, name, 1.7, pointer(page, [{ at: 0.45, on: pill('Season') }, { at: 1.1, on: pill('W/kg') }]));
  },

  map: async (browser, name) => {
    const page = await openDemo(browser);
    await openActivity(page);
    const expand = page.getByRole('button', { name: 'Expand map' }).first();
    const satellite = page.getByRole('button', { name: 'Satellite' }).last();
    // Fetch the tiles of both layers beforehand.
    await expand.click();
    await page.getByRole('button', { name: 'Satellite' }).last().click();
    await wait(page, 3000);
    await tilesReady(page);
    await page.getByRole('button', { name: 'Map', exact: true }).last().click();
    await wait(page, 2000);
    await page.getByRole('button', { name: 'Close expanded map' }).click();
    await wait(page, 1000);
    const s = await scroller(page.locator('.leaflet-container').first(), 190);
    await s.to(s.target);
    await freeze(page);
    await film(page, name, 2.2, pointer(page, [{ at: 0.4, on: expand }, { at: 1.35, on: satellite }]));
  },

  expand: async (browser, name) => {
    const page = await openDemo(browser);
    await openActivity(page);
    const button = page.getByRole('button', { name: /Expand Power chart/i });
    const s = await scroller(button, 150);
    await s.to(s.target);
    await wait(page, 1000);
    const at = (fx) => async () => {
      const box = await page.locator('div.fixed.inset-0 .recharts-surface').first().boundingBox();
      return { x: box.x + box.width * fx, y: box.y + box.height * 0.5 };
    };
    await freeze(page);
    await film(
      page,
      name,
      2.1,
      pointer(page, [
        { at: 0.4, on: button },
        { at: 1.05, on: at(0.5), dragTo: at(0.76), until: 1.5 },
      ])
    );
  },

  city: studio('city', 1.5, 30),

  stretches: async (browser, name) => {
    const page = await openDemo(browser);
    const first = await openStretches(page);
    await freeze(page);
    const click = pointer(page, [{ at: 0.45, on: first }]);
    let s;
    await film(page, name, 2.5, async (t) => {
      await click(t);
      if (t >= 1.4) {
        s ??= await scroller(first, 110);
        await s.to(s.target * ease(clamp((t - 1.4) / 0.8)));
      }
    });
  },

  phoneActivity: async (browser, name) => {
    const pages = [];
    for (let i = 0; i < 3; i++) pages.push(await openDemo(browser, { phone: true }));
    const [left, middle, right] = pages;
    await openActivity(left);
    await openActivity(middle);
    const first = await openStretches(right);
    const map = await scroller(left.locator('.leaflet-container').first(), 120);
    await map.to(map.target);
    await wait(left, 1500);
    await tilesReady(left);
    const charts = await scroller(middle.getByRole('button', { name: /Expand Altitude chart/i }), 90);
    await charts.to(charts.target);
    await wait(middle, 1000);
    for (const page of pages) await freeze(page);
    const tap = pointer(right, [{ at: 0.6, on: first }]);
    const shot = await film(pages, name, 2.1, async (t) => {
      await charts.to(charts.target + 620 * ease(clamp((t - 0.2) / 1.7)));
      await tap(t);
    });
    await compose(browser, name, shot);
  },

  records: async (browser, name) => {
    const page = await openDemo(browser);
    await openTab(page, 'Fitness & Form');
    const records = page.getByRole('tab', { name: 'Records' });
    await records.waitFor();
    await freeze(page);
    const click = pointer(page, [{ at: 0.35, on: records }]);
    await film(page, name, 1.5, click);
  },

  plan: async (browser, name) => {
    const page = await openDemo(browser);
    await openTab(page, 'Plan');
    await freeze(page);
    await film(page, name, 1.6, pointer(page, [{ at: 0.5, on: page.getByRole('button', { name: 'Previous month' }) }]));
  },

  phoneRide: async (browser, name) => {
    const pages = [];
    for (let i = 0; i < 3; i++) pages.push(await openDemo(browser, { phone: true }));
    const [left, middle, right] = pages;
    await openTab(left, 'Fitness & Form');
    await openTab(right, 'Plan');
    await ride(middle, { settle: 20 });
    for (const page of [left, right]) await freeze(page);
    const chart = await scroller(left.getByRole('heading', { name: /Chronic Training Load/ }), 130);
    await chart.to(chart.target);
    const shot = await film(pages, name, 1.7, (t) => chart.to(chart.target + 420 * ease(clamp((t - 0.2) / 1.4))));
    await compose(browser, name, shot);
  },
};

// --- Encoding -----------------------------------------------------------------

const ffmpeg = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

/** Joins the clips with crossfades; the last fades into the first, so the loop has no seam. */
function joinClips(names) {
  const length = (n) => readdirSync(join(work, n)).length / FPS;
  const inputs = [...names, names[0]].flatMap((n) => ['-framerate', String(FPS), '-i', join(work, n, '%04d.jpg')]);
  const filters = [...names, names[0]].map(
    (_, i) => `[${i}:v]scale=${SIZE.width}:${SIZE.height}:flags=lanczos:out_range=tv,fps=${FPS},format=yuv444p,setsar=1,settb=AVTB[c${i}]`
  );
  let last = 'c0';
  let total = length(names[0]);
  for (let i = 1; i <= names.length; i++) {
    // The closing copy of the first clip only lasts as long as the fade.
    const from = i === names.length ? `head` : `c${i}`;
    if (i === names.length) filters.push(`[c${i}]trim=0:${FADE + 1 / FPS},setpts=PTS-STARTPTS[head]`);
    filters.push(`[${last}][${from}]xfade=transition=fade:duration=${FADE}:offset=${(total - FADE).toFixed(4)}[x${i}]`);
    total += (i === names.length ? FADE : length(names[i])) - FADE;
    last = `x${i}`;
  }
  filters.push(`[${last}]trim=${FADE}:${total.toFixed(4)},setpts=PTS-STARTPTS,format=yuv420p[out]`);
  const master = join(work, 'master.mkv');
  ffmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-r', String(FPS), '-c:v', 'libx264', '-qp', '0', '-preset', 'ultrafast', master]);
  return master;
}

const mb = (path) => statSync(path).size / 1e6;

function encode(master) {
  const out = DRAFT ? work : OUT;
  mkdirSync(out, { recursive: true });
  const mp4 = join(out, 'hero.mp4');
  for (const crf of [23, 25, 27, 29, 31]) {
    ffmpeg(['-i', master, '-an', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
    if (mb(mp4) <= 4.5) break;
  }
  const webp = join(out, 'hero.webp');
  for (const [fps, quality] of [[15, 72], [12, 68], [12, 55], [12, 40]]) {
    ffmpeg(['-i', master, '-an', '-vf', `fps=${fps},scale=960:-2:flags=lanczos`, '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(quality), '-compression_level', '5', '-loop', '0', webp]);
    if (mb(webp) <= 8) break;
  }
  for (const f of [mp4, webp]) console.log(`${f}: ${mb(f).toFixed(2)} MB`);
}

// --- Main ---------------------------------------------------------------------

const unknown = only.filter((name) => !(name in SCENES));
if (unknown.length) {
  console.error(`Unknown clips: ${unknown.join(', ')}. Choose from: ${Object.keys(SCENES).join(', ')}`);
  process.exit(1);
}

work = process.env.HERO_WORK ? resolve(process.env.HERO_WORK) : mkdtempSync(join(tmpdir(), 'veloberg-hero-'));
mkdirSync(work, { recursive: true });

const server = await startServer();
let failed = [];
try {
  const queue = [...(only.length ? only : Object.keys(SCENES))];
  // A few browsers at a time, one clip each.
  await Promise.all(
    Array.from({ length: JOBS }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const browser = await chromium.launch({
          channel: 'chromium',
          executablePath: process.env.CHROMIUM_PATH || undefined,
          args: ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'],
        });
        try {
          readdirSync(work)
            .filter((d) => d === name || d.startsWith(`${name}.`))
            .forEach((d) => rmSync(join(work, d), { recursive: true, force: true }));
          await SCENES[name](browser, name);
          console.log(`  ${name}: done`);
        } catch (e) {
          failed.push(name);
          rmSync(join(work, name), { recursive: true, force: true });
          console.error(`  ${name}: ${e.message.split('\n').slice(0, 4).join(' | ')}`);
        } finally {
          await browser.close();
        }
      }
    })
  );
} finally {
  await server.close();
}

if (failed.length) {
  console.error(`Failed clips: ${failed.join(' ')}. Frames kept in ${work}`);
  process.exit(1);
}
const names = Object.keys(SCENES);
if (names.every((name) => existsSync(join(work, name))) && (!only.length || process.env.HERO_WORK)) {
  encode(joinClips(names));
  if (!process.env.HERO_WORK) rmSync(work, { recursive: true, force: true });
} else {
  console.log(`Frames kept in ${work}`);
}
