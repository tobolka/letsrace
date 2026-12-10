import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap outline-none touch-manipulation [-webkit-tap-highlight-color:transparent] transition-[transform,background-color,color,border-color,box-shadow] duration-150 ease-out active:scale-[0.97] disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-primary/90",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-destructive/90",
        outline:
          "border bg-background dark:border-input dark:bg-input/30 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:text-accent-foreground dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-secondary/80",
        ghost:
          "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:text-accent-foreground dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent/50",
        link: "text-primary underline-offset-4 [@media(hover:hover)_and_(pointer:fine)]:hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3 [@media(pointer:coarse)]:h-11",
        // A touch target wants 44px; a chip that says which series a race
        // belongs to is not a touch target. Held at 44 it became a pill four
        // times taller than its own words, so on a phone it grows to a
        // proportioned 32 and takes the padding to match.
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:px-2.5",
        sm: "h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5 [@media(pointer:coarse)]:h-11",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4 [@media(pointer:coarse)]:h-12",
        icon: "size-9 [@media(pointer:coarse)]:size-11",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3 [@media(pointer:coarse)]:size-8",
        "icon-sm": "size-8 [@media(pointer:coarse)]:size-11",
        "icon-lg": "size-10 [@media(pointer:coarse)]:size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/**
 * An icon-only button says what it does in a tooltip. The `icon*` sizes take
 * it from `tooltip`, else `title`, else `aria-label`; any size can pass
 * `tooltip` explicitly, and `tooltip={false}` opts out. A native `title`
 * would show a second, slower tooltip, so it is dropped once ours is shown.
 */
function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  tooltip,
  tooltipSide,
  title,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    tooltip?: React.ReactNode | false
    tooltipSide?: React.ComponentProps<typeof TooltipContent>["side"]
  }) {
  const Comp = asChild ? Slot.Root : "button"
  const iconOnly = typeof size === "string" && size.startsWith("icon")
  const label =
    tooltip === false
      ? null
      : (tooltip ?? (iconOnly ? (title ?? props["aria-label"]) : null))

  const button = (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      title={label ? undefined : title}
      {...props}
    />
  )
  if (!label) return button

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side={tooltipSide}>{label}</TooltipContent>
    </Tooltip>
  )
}

export { Button, buttonVariants }
