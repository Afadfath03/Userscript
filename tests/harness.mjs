// Resolves Playwright from the repo, then from the global npm root, so the
// suites run without a package.json or node_modules
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

function load() {
  const candidates = [];
  try {
    candidates.push(require.resolve('playwright'));
  } catch {
    // not installed in the repo
  }
  try {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
    candidates.push(require.resolve('playwright', { paths: [root] }));
  } catch {
    // no global root
  }
  candidates.push('/usr/lib/node_modules/playwright/index.js');

  for (const path of candidates) {
    try {
      return require(path);
    } catch {
      // try the next one
    }
  }
  throw new Error('Playwright not found. Install it globally, or set it up in the repo.');
}

const { chromium: rawChromium } = load();

function fallbackExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    if (existsSync(rawChromium.executablePath())) return undefined;
  } catch {
    // fall back to system Chromium when Playwright's bundled binary is absent
  }
  return existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
}

const chromium = Object.create(rawChromium, {
  launch: {
    value(options = {}) {
      if (options.executablePath) return rawChromium.launch(options);
      const executablePath = fallbackExecutable();
      return rawChromium.launch(executablePath ? { ...options, executablePath } : options);
    },
  },
});

export { chromium };
export const scriptPath = (file) => {
  const rel = file.includes('/')
    ? file
    : `${file.startsWith('youtube-music-') ? 'youtube-music' : 'youtube'}/${file}`;
  return fileURLToPath(new URL(`../scripts/${rel}`, import.meta.url));
};
