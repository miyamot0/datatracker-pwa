import { toast } from 'sonner';

export function classifyDesktopLink(href: string, origin: string): 'local' | 'external' | 'blocked' {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return 'blocked';
  }

  if (url.username || url.password) return 'blocked';
  if (url.protocol === 'blob:' && url.origin === origin) return 'local';
  if (url.origin === origin && (url.protocol === 'http:' || url.protocol === 'https:')) return 'local';
  if (url.protocol === 'https:' || url.protocol === 'http:') return 'external';
  return 'blocked';
}

export function installDesktopExternalLinks() {
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
      const link = event.target.closest('a[href]');
      if (!(link instanceof HTMLAnchorElement)) return;

      const action = classifyDesktopLink(link.href, window.location.origin);
      if (action === 'local') return;

      event.preventDefault();
      event.stopPropagation();
      if (action === 'blocked') {
        toast.error('This link cannot be opened because its address is not permitted.');
        return;
      }

      void import('@tauri-apps/plugin-opener')
        .then(({ openUrl }) => openUrl(link.href))
        .catch((error: unknown) => {
          console.error('Unable to open external link:', error);
          toast.error('Unable to open the link in your browser.');
        });
    },
    true,
  );
}
