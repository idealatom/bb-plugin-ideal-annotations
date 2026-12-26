import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { useImages } from "@/lib/images";
import type { Image } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The images of a comment in a row; `loading` more are being uploaded, and `fixed` cannot be removed. */
export function CommentImages(props: {
  images: Image[];
  loading?: number;
  fixed?: Image;
  onRemove?: (image: Image) => void;
  className?: string;
}) {
  const { images, loading = 0, fixed, onRemove, className } = props;
  if (images.length + loading === 0) return null;
  return (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      {images.map((image) => (
        <div key={image.path} className="relative h-16 min-w-10 overflow-hidden rounded-md border border-border bg-muted">
          <Thumbnail image={image} />
          {onRemove && image !== fixed && (
            <button
              type="button"
              aria-label={`Remove ${image.name}`}
              onClick={() => onRemove(image)}
              className="absolute right-1 top-1 grid size-4.5 cursor-pointer place-items-center rounded-full bg-popover/90 text-popover-foreground hover:bg-popover"
            >
              <Icon name="X" className="size-3" aria-hidden />
            </button>
          )}
        </div>
      ))}
      {Array.from({ length: loading }, (_, index) => (
        <div key={index} className="h-16 w-16 animate-pulse rounded-md border border-border bg-muted" />
      ))}
    </div>
  );
}

function Thumbnail({ image }: { image: Image }) {
  const images = useImages();
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let current = true;
    images.url(image).then(
      (url) => current && setSrc(url),
      // The file is gone; its name stays as the image's text.
      () => current && setSrc(""),
    );
    return () => void (current = false);
  }, [images, image]);
  if (src === "") return <span className="block max-w-40 truncate p-2 text-xs text-muted-foreground">{image.name}</span>;
  return src ? <img src={src} alt={image.name} className="block h-full max-w-50 object-cover" /> : null;
}
