// Run before the stylesheet and app so a saved override applies to the first paint.
try {
  const theme = localStorage.getItem('kb:theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch { /* With storage disabled, CSS follows the system preference. */ }
