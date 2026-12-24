(() => {
  const key = 'compare-theme';
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const saved = () => {
    try { const value = localStorage.getItem(key); return value === 'light' || value === 'dark' ? value : null; } catch { return null; }
  };
  const apply = theme => {
    root.dataset.theme = theme;
    document.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
  };
  const current = () => saved() ?? (media.matches ? 'dark' : 'light');
  apply(current());
  const follow = event => { if (!saved()) apply(event.matches ? 'dark' : 'light'); };
  if (media.addEventListener) media.addEventListener('change', follow); else media.addListener(follow);
  addEventListener('storage', event => { if (event.key === key) apply(current()); });
  window.compareTheme = {
    get: () => (root.dataset.theme === 'dark' ? 'dark' : 'light'),
    toggle: () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(key, next); } catch { /* storage off */ }
      apply(next);
    },
  };
})();
