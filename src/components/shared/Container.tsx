import type { ReactNode } from "react";

const widths = {
  page: "max-w-page",
  narrow: "max-w-narrow",
  /** Reading width for long text (privacy policy) */
  text: "max-w-[calc(44rem+2*var(--page-px))]",
};

type ContainerProps = {
  children: ReactNode;
  /**
   * Max width. A max-w-* in className would not override max-w-page:
   * both set max-width, and the stylesheet order decides, not the class order.
   */
  width?: keyof typeof widths;
  className?: string;
};

/** Max-width page wrapper with the responsive side gutter. */
export function Container({ children, width = "page", className = "" }: ContainerProps) {
  return (
    <div className={`mx-auto w-full px-(--page-px) ${widths[width]} ${className}`}>
      {children}
    </div>
  );
}
