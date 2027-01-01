// Records the promo video of the landing page and the README from the real app in
// demo mode (#371). Needs ffmpeg and a Chromium (the Playwright one, or set
// CHROMIUM_PATH); run `npm install` first. The map tiles need the network.
//
//   node scripts/hero-video.mjs             record and write docs/media/
//   node scripts/hero-video.mjs today city  record only those clips (to try them)
//
// Nothing is filmed in real time: the page runs on a fake clock that is stepped
// one frame at a time, with one screenshot per frame, so motion stays smooth
// however slow the machine is. Raw frames stay in a temporary directory.
import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs/media');
const PORT = 5197;
const URL_APP = `http://localhost:${PORT}/`;
const FPS = 30;
const FADE = 0.3;
const SIZE = { width: 1440, height: 900 };

const work = mkdtempSync(join(tmpdir(), 'veloberg-hero-'));
const only = process.argv.slice(2);

// --- Dev server ---------------------------------------------------------------

// Empty Supabase settings (they win over any .env file) show the demo button.
async function startServer() {
  const server = spawn(
    resolve(ROOT, 'node_modules/.bin/vite'),
    ['--port', String(PORT), '--strictPort'],
    { cwd: ROOT, env: { ...process.env, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }, stdio: 'ignore' }
  );
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`The dev server stopped (is port ${PORT} taken?)`);
    try {
      if ((await fetch(URL_APP)).ok) return server;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  server.kill();
  throw new Error('The dev server did not start');
}

// --- Page helpers -------------------------------------------------------------

const wait = (page, ms) => page.waitForTimeout(ms);

async function openTab(page, name) {
  await page.getByRole('navigation').getByRole('button', { name }).first().click();
  await page.evaluate(() => {
    document.querySelectorAll('*').forEach((el) => el.scrollTop && (el.scrollTop = 0));
  });
  await page.mouse.move(2, 450);
  await wait(page, 2500);
}

/** Stops the clock: from here on time moves only with `step`. */
async function freeze(page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(new Date(now + 500));
}

/** Advances the page by one video frame, CSS animations included. */
async function step(page, ms) {
  await page.clock.runFor(ms);
  await page.evaluate((dt) => {
    for (const a of document.getAnimations()) {
      a.__t = (a.__t ?? Number(a.currentTime ?? 0)) + dt;
      a.pause();
      a.currentTime = a.__t;
    }
  }, ms);
}

/** Films `seconds` of the page; `each(t)` runs before every frame, t in [0, 1]. */
async function film(page, name, seconds, each) {
  const dir = join(work, name);
  mkdirSync(dir);
  const frames = Math.round(seconds * FPS);
  let clock = 0;
  for (let i = 0; i < frames; i++) {
    if (each) await each(i / (frames - 1));
    const next = Math.round(((i + 1) * 1000) / FPS);
    await step(page, next - clock);
    clock = next;
    await page.screenshot({ path: join(dir, `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 95 });
  }
  console.log(`  ${name}: ${frames} frames`);
}

const ease = (t) => t * t * (3 - 2 * t);

/** Marks the scrolling element that holds `locator`, and returns how to move it. */
async function scroller(locator, offset = 90) {
  const target = await locator.evaluate((el, off) => {
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) {
      box = box.parentElement;
    }
    const root = box ?? document.scrollingElement;
    document.querySelectorAll('[data-hero-scroll]').forEach((e) => e.removeAttribute('data-hero-scroll'));
    root.setAttribute('data-hero-scroll', '');
    const top = box ? box.getBoundingClientRect().top : 0;
    return Math.max(0, root.scrollTop + el.getBoundingClientRect().top - top - off);
  }, offset);
  const to = (y) =>
    locator.page().evaluate((v) => (document.querySelector('[data-hero-scroll]').scrollTop = v), y);
  return { target, to };
}

// --- Scenes -------------------------------------------------------------------

async function studio(page, name, { world, workout, settle }) {
  await openTab(page, 'Ride');
  await page.getByRole('combobox', { name: 'World' }).selectOption(world);
  await page.getByRole('button', { name: 'Workout', exact: true }).click();
  const dialog = page.locator('div.fixed.inset-0').last();
  if (workout) await dialog.getByText(workout).first().click();
  else await dialog.getByText('Free Ride', { exact: true }).click();
  await wait(page, 800);

  // The Simulate button is for the admin only: start the same simulator on the
  // manager the app gave to the studio.
  await page.evaluate(() => {
    const el = document.querySelector('main select');
    let fiber = el[Object.keys(el).find((k) => k.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.bluetoothManager) fiber = fiber.return;
    fiber.memoizedProps.bluetoothManager.startSimulation();
  });
  await page.getByRole('button', { name: 'START', exact: true }).click();
  // Skip the warm-up: the first work interval has better numbers.
  if (workout) await page.locator('button:has(svg.lucide-skip-forward)').first().click();
  await page.mouse.move(2, 450);
  await freeze(page);
  // Let power, speed and heart rate settle and find a good spot on the road.
  await page.clock.runFor(settle * 1000);
  await film(page, name, 4);
  await page.clock.resume();
  await page.getByRole('button', { name: 'STOP' }).click();
  await wait(page, 500);
  await page.keyboard.press('Escape');
  // A fresh start for the next scene: the summary dialog and the session go away.
  await page.reload();
  await enterDemo(page);
}

const SCENES = {
  alps: (page) => studio(page, 'alps', { world: 'alps', settle: 55 }),

  today: async (page) => {
    await openTab(page, 'Fitness & Form');
    await freeze(page);
    await page.getByRole('navigation').getByRole('button', { name: 'Today' }).first().dispatchEvent('click');
    await page.clock.runFor(1200);
    const s = await scroller(page.getByText('Daily Recovery & Readiness'), 110);
    await s.to(0);
    await film(page, 'today', 3, (t) => s.to(130 * ease(t)));
    await page.clock.resume();
  },

  fitness: async (page) => {
    await openTab(page, 'Fitness & Form');
    const title = page.getByRole('heading', { name: /Chronic Training Load/ });
    const chart = page.locator('.recharts-wrapper').first();
    await chart.waitFor();
    const box = await chart.boundingBox();
    await title.waitFor();
    await freeze(page);
    await film(page, 'fitness', 3.2, (t) =>
      page.mouse.move(box.x + box.width * (0.2 + 0.72 * ease(t)), box.y + box.height * 0.45)
    );
    await page.clock.resume();
  },

  cross: (page) => studio(page, 'cross', { world: 'cross', workout: 'Sweet Spot Progression', settle: 40 }),

  activity: async (page) => {
    await openTab(page, 'Activities');
    await page.getByText('Valpolicella Hills Endurance Loop').first().click();
    await page.locator('.leaflet-container').first().waitFor();
    await wait(page, 5000);
    const map = await scroller(page.locator('.leaflet-container').first(), 190);
    await map.to(map.target);
    await page.waitForFunction(() =>
      [...document.querySelectorAll('img.leaflet-tile')].every((img) => img.complete && img.naturalWidth > 0)
    );
    await wait(page, 1500);
    const charts = await scroller(page.locator('.recharts-wrapper').first(), 170);
    await freeze(page);
    await film(page, 'activity', 4.8, (t) => {
      const p = ease(Math.min(1, Math.max(0, (t - 0.35) / 0.5)));
      return charts.to(map.target + (charts.target - map.target) * p);
    });
    await page.clock.resume();
  },

  city: (page) => studio(page, 'city', { world: 'city', settle: 30 }),

  power: async (page) => {
    await openTab(page, 'Fitness & Form');
    await showChart(page, /Mean Maximal Power/, 'power', 3.2);
  },

  forecast: async (page) => {
    await openTab(page, 'Fitness & Form');
    await showChart(page, /Fitness and form ahead/, 'forecast', 3);
  },
};

/** Scrolls to a chart of the Fitness page and moves the pointer along it. */
async function showChart(page, heading, name, seconds) {
  const title = page.getByRole('heading', { name: heading }).first();
  // Charts below the fold are mounted only when they come near.
  for (let i = 0; i < 40 && !(await title.count()); i++) {
    await page.mouse.move(720, 500);
    await page.mouse.wheel(0, 600);
    await wait(page, 300);
  }
  const s = await scroller(title, 140);
  await s.to(s.target);
  await wait(page, 2000);
  await s.to((await scroller(title, 140)).target);
  await wait(page, 500);
  const titleBox = await title.boundingBox();
  let box;
  for (const chart of await page.locator('.recharts-wrapper').all()) {
    const b = await chart.boundingBox();
    if (b && b.y > titleBox.y) {
      box = b;
      break;
    }
  }
  await freeze(page);
  await film(page, name, seconds, (t) =>
    page.mouse.move(box.x + box.width * (0.15 + 0.7 * ease(t)), box.y + box.height * 0.5)
  );
  await page.clock.resume();
}

async function enterDemo(page) {
  const demo = page.getByRole('button', { name: /try the demo/i });
  const nav = page.getByRole('navigation').getByRole('button', { name: 'Today' }).first();
  await demo.or(nav).first().waitFor();
  if (await demo.isVisible()) await demo.click();
  await nav.waitFor();
  await wait(page, 1500);
}

// --- Encoding -----------------------------------------------------------------

const ffmpeg = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

/** Joins the clips with crossfades; the last fades into the first, so the loop has no seam. */
function joinClips(names) {
  const length = (n) => readdirSync(join(work, n)).length / FPS;
  const inputs = [...names, names[0]].flatMap((n) => ['-framerate', String(FPS), '-i', join(work, n, '%04d.jpg')]);
  const filters = [...names, names[0]].map(
    (_, i) => `[${i}:v]scale=${SIZE.width}:${SIZE.height}:flags=lanczos:out_range=tv,format=yuv444p,setsar=1,settb=AVTB[c${i}]`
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
  mkdirSync(OUT, { recursive: true });
  const mp4 = join(OUT, 'hero.mp4');
  for (const crf of [23, 25, 27, 29, 31]) {
    ffmpeg(['-i', master, '-an', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
    if (mb(mp4) <= 4) break;
  }
  const webm = join(OUT, 'hero.webm');
  ffmpeg(['-i', master, '-an', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '38', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '1', '-pix_fmt', 'yuv420p', webm]);
  // Worth a second file only when clearly smaller.
  if (mb(webm) > Math.min(3, mb(mp4) * 0.8)) rmSync(webm);

  const webp = join(OUT, 'hero.webp');
  for (const [fps, quality] of [[15, 72], [12, 68], [12, 55], [12, 40]]) {
    ffmpeg(['-i', master, '-an', '-vf', `fps=${fps},scale=960:-2:flags=lanczos`, '-c:v', 'libwebp_anim', '-lossless', '0', '-quality', String(quality), '-compression_level', '5', '-loop', '0', webp]);
    if (mb(webp) <= 8) break;
  }
  for (const f of [mp4, webm, webp]) {
    try {
      console.log(`${f}: ${mb(f).toFixed(2)} MB`);
    } catch {
      /* left out */
    }
  }
}

// --- Main ---------------------------------------------------------------------

const server = await startServer();
let browser;
try {
  browser = await chromium.launch({
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'],
  });
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: 1.5,
    locale: 'en-US',
    colorScheme: 'dark',
  });
  await context.addInitScript(() => {
    localStorage.setItem('velopulse_theme', 'dark');
    localStorage.setItem('velopulse_road_quality', 'normal');
    localStorage.setItem('velopulse_road_theme', 'day');
    localStorage.setItem('velopulse_ride_view_mode', 'road');
    // The simulator pill would say the numbers are not from a real trainer.
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent =
        'button[title="Stop the virtual simulator"]{display:none!important} *{caret-color:transparent} .leaflet-control-attribution{margin:0 10px 8px 0!important}';
      document.head.append(style);
    });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
  await page.clock.install();
  await page.goto(URL_APP);
  await enterDemo(page);
  const names = only.length ? only : Object.keys(SCENES);
  for (const name of names) await SCENES[name](page);
  await browser.close();
  browser = undefined;

  if (only.length) {
    console.log(`Frames kept in ${work}`);
  } else {
    encode(joinClips(names));
    rmSync(work, { recursive: true, force: true });
  }
} finally {
  await browser?.close();
  server.kill();
}
