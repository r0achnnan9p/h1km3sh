/** Shared base for self-contained documents served outside the console asset paths. */
export const standaloneTheme = `
  :root {
    color-scheme: light dark;
    --bg: #edf2f8; --surface: #f8faff; --surface2: #e6edf6;
    --text: #152233; --muted: #46566b; --accent: #0067c8; --on-accent: #ffffff;
    --line: rgba(30,55,85,.14); --green: #147d4f; --warning: #8a5200; --coral: #b83a30;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #05060a; --surface: #141a24; --surface2: #1c2532;
      --text: #edf4ff; --muted: #b9c7d9; --accent: #8ab8ff; --on-accent: #07111f;
      --line: rgba(190,215,250,.14); --green: #89d9a8; --warning: #ffd27a; --coral: #ff9d8a;
    }
  }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 var(--font); }
  a { color: var(--accent); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  h1, h2, h3, p, dl, dd { margin: 0; }
  button, input { font: inherit; }
`;
