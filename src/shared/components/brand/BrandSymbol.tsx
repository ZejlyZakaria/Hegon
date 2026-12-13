import Image from "next/image";

interface BrandSymbolProps {
  size: number;
  alt?: string;
  priority?: boolean;
  className?: string;
}

/** Always render the approved master: no duplicate geometry, tint or background. */
export function BrandSymbol({ size, alt = "HEGON", priority = false, className }: BrandSymbolProps) {
  return (
    <Image
      src="/logo/hegon-symbol.svg"
      alt={alt}
      width={size}
      height={size}
      sizes={size + "px"}
      priority={priority}
      className={className}
      unoptimized
    />
  );
}
