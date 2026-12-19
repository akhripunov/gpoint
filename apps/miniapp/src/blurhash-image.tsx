import React, { useEffect, useState } from "react";
import { decode } from "blurhash";
export function BlurHashImage({
  hash,
  src,
  alt,
  width,
  height,
  prioritize,
}: {
  hash?: string;
  src: string;
  alt: string;
  width?: number | null;
  height?: number | null;
  prioritize: boolean;
}) {
  const [placeholder, setPlaceholder] = useState<string>();
  useEffect(() => {
    if (!hash) return;
    try {
      const pixels = decode(hash, 32, 32);
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      canvas
        .getContext("2d")!
        .putImageData(
          new ImageData(new Uint8ClampedArray(pixels).slice(), 32, 32),
          0,
          0,
        );
      setPlaceholder(canvas.toDataURL());
    } catch {
      setPlaceholder(undefined);
    }
  }, [hash]);
  return (
    <img
      loading={prioritize ? "eager" : "lazy"}
      decoding="async"
      ref={(image) => {
        if (image) image.setAttribute("fetchpriority", prioritize ? "high" : "auto");
      }}
      width={width ?? undefined}
      height={height ?? undefined}
      alt={alt}
      src={src}
      style={
        placeholder
          ? { backgroundImage: `url(${placeholder})`, backgroundSize: "cover" }
          : undefined
      }
    />
  );
}
