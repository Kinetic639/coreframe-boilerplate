// Plain helpers for the product gallery, kept out of the "use client" module
// so the server-rendered product card can call them.

export type GalleryImage = { id: string; url: string; alt: string };

/** The product's own pictures (not a variant's), primary first, as gallery images. */
export function productGalleryImages(
  images: Array<{
    id: string;
    variant_id: string | null;
    public_url: string | null;
    storage_path: string | null;
    file_name: string | null;
    sort_order: number;
    is_primary: boolean;
  }>,
  name: string
): GalleryImage[] {
  return images
    .filter((image) => !image.variant_id && (image.public_url ?? image.storage_path))
    .sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)
    .map((image, position) => ({
      id: image.id,
      url: (image.public_url ?? image.storage_path)!,
      alt: image.file_name ? `${name}: ${image.file_name}` : `${name} ${position + 1}`,
    }));
}
