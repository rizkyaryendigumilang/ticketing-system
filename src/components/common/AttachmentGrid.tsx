import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { loadAttachment } from '../../services/attachmentStore';

function isImageAttachment(src: string): boolean {
  if (src.startsWith('data:image/')) return true;
  if (src.startsWith('data:')) return false;
  return !/\.(pdf|txt|log|json)(?:[?#].*)?$/i.test(src);
}

/** Thumbnails that open a full-size view on click, plus download links for document attachments. */
export function AttachmentGrid({ urls, size = 'md' }: { urls: string[]; size?: 'sm' | 'md' }) {
  const [resolvedUrls, setResolvedUrls] = useState<string[]>(urls);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all(
      urls.map(async (u) => {
        if (typeof u === 'string' && u.startsWith('attachment:')) {
          const id = u.slice('attachment:'.length);
          const dataUrl = await loadAttachment(id);
          return dataUrl || u;
        }
        return u;
      }),
    ).then((res) => {
      if (active) setResolvedUrls(res);
    });
    return () => {
      active = false;
    };
  }, [urls]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (resolvedUrls.length === 0) return null;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {resolvedUrls.map((src, i) =>
          isImageAttachment(src) ? (
            <button
              key={i}
              type="button"
              onClick={() => setOpen(src)}
              className="overflow-hidden rounded-md border border-line hover:border-ink"
              aria-label={`Perbesar lampiran ${i + 1}`}
            >
              <img
                src={src}
                alt=""
                loading="lazy"
                decoding="async"
                className={size === 'sm' ? 'h-14 w-20 object-cover' : 'h-24 w-36 object-cover'}
              />
            </button>
          ) : (
            <a
              key={i}
              href={src}
              download={`lampiran-${i + 1}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink hover:border-ink"
            >
              Lampiran Berkas #{i + 1}
            </a>
          ),
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lampiran"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-xs"
          onClick={() => setOpen(null)}
        >
          <button type="button" className="absolute right-4 top-4 rounded-md p-2 text-white hover:bg-white/10" aria-label="Tutup">
            <X className="h-5 w-5" />
          </button>
          <img
            src={open}
            alt="Lampiran"
            decoding="async"
            className="max-h-full max-w-full rounded-md object-contain"
          />
        </div>
      )}
    </>
  );
}
