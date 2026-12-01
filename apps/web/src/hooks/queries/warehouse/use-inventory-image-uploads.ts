"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { keepFileInMemory } from "@/hooks/queries/attachments/direct-upload";
import {
  uploadInventoryImage,
  type UploadedInventoryImage,
} from "@/lib/media/inventory-image-direct-upload";

export type InventoryImageUploadStatus = "uploading" | "done" | "failed";

export interface InventoryImageUpload {
  id: string;
  /** Object URL of the picked photo: shown at once, before anything is sent. */
  preview: string;
  name: string;
  status: InventoryImageUploadStatus;
  /** 0..1 while the photo is being sent. */
  progress: number;
  payload: UploadedInventoryImage | null;
  /** Kept on the photo (for example the variant it was added for). */
  variantId: string | null;
}

/** Photos sent at once: each one is decoded to shrink it, which costs memory on phones. */
const PARALLEL_UPLOADS = 2;

/** Largest photo accepted before shrinking (the server checks the shrunk file again). */
export const MAX_PICKED_IMAGE_BYTES = 25 * 1024 * 1024;

/**
 * Product photos sent the way task attachments are: each one appears at once
 * with its own progress bar and starts uploading the moment it is picked.
 * `onUploaded` runs for each photo as soon as it is in storage (the edit form
 * records it on the product right away); the create form waits for
 * `settled()` and records them once the product exists.
 */
export function useInventoryImageUploads(
  orgId: string | null | undefined,
  onUploaded?: (item: InventoryImageUpload) => void
) {
  const [items, setItems] = useState<InventoryImageUpload[]>([]);
  const itemsRef = useRef<InventoryImageUpload[]>([]);
  const files = useRef(new Map<string, Promise<File>>());
  const running = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  const waiters = useRef(new Set<() => void>());
  const mounted = useRef(true);
  const uploadedRef = useRef(onUploaded);
  uploadedRef.current = onUploaded;

  const commit = useCallback(
    (next: (current: InventoryImageUpload[]) => InventoryImageUpload[]) => {
      itemsRef.current = next(itemsRef.current);
      if (mounted.current) setItems(itemsRef.current);
      if (itemsRef.current.every((item) => item.status !== "uploading")) {
        waiters.current.forEach((resolve) => resolve());
        waiters.current.clear();
      }
    },
    []
  );

  const patch = useCallback(
    (id: string, changes: Partial<InventoryImageUpload>) =>
      commit((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item))),
    [commit]
  );

  const pump = useCallback(() => {
    if (!orgId) return;
    while (running.current.size < PARALLEL_UPLOADS && queue.current.length > 0) {
      const id = queue.current.shift()!;
      const file = files.current.get(id);
      if (!file) continue;
      running.current.add(id);
      void file
        .then((copy) =>
          uploadInventoryImage({
            orgId,
            file: copy,
            onProgress: (fraction) => {
              // The last few percent are the small versions and the record.
              if (itemsRef.current.some((item) => item.id === id)) {
                patch(id, { progress: Math.min(fraction, 0.95) });
              }
            },
          })
        )
        .then((payload) => {
          files.current.delete(id);
          if (!itemsRef.current.some((item) => item.id === id)) return;
          patch(id, { status: "done", progress: 1, payload });
          const item = itemsRef.current.find((entry) => entry.id === id);
          if (item) uploadedRef.current?.(item);
        })
        .catch(() => patch(id, { status: "failed" }))
        .finally(() => {
          running.current.delete(id);
          pump();
        });
    }
  }, [orgId, patch]);

  useEffect(() => {
    pump();
  }, [pump]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Adds the picked photos at once (with their previews) and starts sending
   * them. Returns the added ones; files that are not images or too large are
   * left out and counted in `skipped`.
   */
  const add = useCallback(
    (
      list: FileList | File[] | null | undefined,
      options: { limit?: number; variantId?: string | null } = {}
    ): { added: InventoryImageUpload[]; skipped: number } => {
      const picked = Array.from(list ?? []);
      const images = picked.filter(
        (file) =>
          (file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic)$/i.test(file.name)) &&
          file.size > 0 &&
          file.size <= MAX_PICKED_IMAGE_BYTES
      );
      const room = options.limit == null ? images.length : Math.max(options.limit, 0);
      const accepted = images.slice(0, room);
      const added = accepted.map((file) => {
        const id = crypto.randomUUID();
        // Copied right away: on iPhones a picked file can stop being readable later.
        files.current.set(id, keepFileInMemory(file));
        queue.current.push(id);
        return {
          id,
          preview: URL.createObjectURL(file),
          name: file.name,
          status: "uploading" as const,
          progress: 0,
          payload: null,
          variantId: options.variantId ?? null,
        };
      });
      if (added.length) commit((current) => [...current, ...added]);
      pump();
      return { added, skipped: picked.length - accepted.length };
    },
    [commit, pump]
  );

  /** Takes a photo off the list (its preview stays valid for whoever still shows it). */
  const remove = useCallback(
    (id: string) => {
      files.current.delete(id);
      queue.current = queue.current.filter((queued) => queued !== id);
      commit((current) => current.filter((entry) => entry.id !== id));
    },
    [commit]
  );

  const retry = useCallback(
    (id: string) => {
      if (!files.current.has(id)) return;
      patch(id, { status: "uploading", progress: 0 });
      queue.current.push(id);
      pump();
    },
    [patch, pump]
  );

  /** Puts the photo first (the primary one). */
  const makeFirst = useCallback(
    (id: string) =>
      commit((current) => {
        const item = current.find((entry) => entry.id === id);
        return item ? [item, ...current.filter((entry) => entry.id !== id)] : current;
      }),
    [commit]
  );

  /** Waits until no photo is still being sent; returns the list as it then stands. */
  const settled = useCallback((): Promise<InventoryImageUpload[]> => {
    if (itemsRef.current.every((item) => item.status !== "uploading")) {
      return Promise.resolve(itemsRef.current);
    }
    return new Promise((resolve) => waiters.current.add(() => resolve(itemsRef.current)));
  }, []);

  const uploading = items.filter((item) => item.status === "uploading").length;
  const failed = items.filter((item) => item.status === "failed").length;

  return { items, add, remove, retry, makeFirst, settled, uploading, failed };
}
