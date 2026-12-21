// The FieldNotes mark (made from branding/mark.svg by `pnpm brand:build`).
// Always shown beside the name "FieldNotes", so it is decorative (alt=""): a
// screen reader says the name once. Width and height are fixed, so nothing
// moves when it loads.

export function BrandMark({ size }: { size: number }) {
  // A plain <img>: a 1 KB SVG gains nothing from next/image.
  return <img className="brand-mark" src="/brand/mark-tile.svg" width={size} height={size} alt="" />;
}

/** Above the heading of the pages seen before signing in. `name` when the heading is not already the name. */
export function AuthBrand({ name }: { name?: string }) {
  return (
    <p className="auth-brand">
      <BrandMark size={40} />
      {name}
    </p>
  );
}
