/** Provided by desktop/preload.cjs; absent in a browser. */
interface Window {
  desktop?: { setTheme(theme: 'dark' | 'light'): void };
}
