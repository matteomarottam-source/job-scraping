// Dark theme before the first paint (no flash). A file, not inline: the site's security policy forbids inline scripts.
try { const t = localStorage.getItem('jh-theme'); if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark') } catch {}
