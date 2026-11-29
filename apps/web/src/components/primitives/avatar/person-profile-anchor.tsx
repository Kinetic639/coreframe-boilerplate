"use client";

import * as React from "react";
import { usePersonProfileHref } from "@/hooks/use-person-profile-href";

/**
 * Link to a person's profile from an avatar card: opens /members/<slug> in the
 * viewer's language directly, without a redirect from the user id.
 */
export function PersonProfileAnchor({
  href,
  ...props
}: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string }) {
  const profileHref = usePersonProfileHref();
  return <a href={profileHref(href)} {...props} />;
}
