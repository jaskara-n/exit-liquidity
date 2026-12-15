"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * shadcn/ui Sheet (Radix Dialog), bottom side only: slides up from the bottom on
 * phones and sits centred on wide screens. Radix gives focus trapping, Escape to
 * close and aria-modal; the title and description label the dialog.
 */
export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetClose = Dialog.Close;

export function SheetContent({
  className,
  children,
  title,
  description,
  ...props
}: ComponentProps<typeof Dialog.Content> & { title: ReactNode; description?: ReactNode }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] data-[state=closed]:animate-[sheet-fade-out_160ms_ease-in] data-[state=open]:animate-[sheet-fade-in_200ms_ease-out]"
      />
      <Dialog.Content
        data-slot="sheet"
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[88dvh] w-full max-w-[560px] flex-col rounded-t-xl border border-b-0 border-border-strong bg-surface text-foreground shadow-[0_-24px_60px_rgb(0_0_0/0.5)] outline-none",
          "pb-[env(safe-area-inset-bottom)]",
          "data-[state=closed]:animate-[sheet-down_200ms_cubic-bezier(0.4,0,1,1)] data-[state=open]:animate-[sheet-up_320ms_cubic-bezier(0.22,1,0.36,1)]",
          className,
        )}
        {...props}
      >
        <div className="flex justify-center pt-2" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-border-strong" />
        </div>
        <div className="flex items-start justify-between gap-4 px-5 pt-3">
          <div className="min-w-0">
            <Dialog.Title className="m-0 text-lg font-semibold tracking-tight">
              {title}
            </Dialog.Title>
            {description ? (
              <Dialog.Description className="m-0 mt-1 text-[13px] text-muted-foreground">
                {description}
              </Dialog.Description>
            ) : (
              <Dialog.Description className="sr-only">Details and options</Dialog.Description>
            )}
          </div>
          <Dialog.Close
            className="-mr-2 grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            aria-label="Close"
          >
            <X className="size-5" aria-hidden />
          </Dialog.Close>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-5">
          {children}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
