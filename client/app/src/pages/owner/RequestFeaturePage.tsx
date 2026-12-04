// Request a feature — /owner/request-feature. Shared by personal and business
// workspaces. Files a "feature" support ticket through POST /api/tickets.
import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { Plus, X } from "lucide-react";

import { FEATURE_REQUEST_AREAS } from "@shared/featureRequests";
import { PAGE_CONTAINER_CLASSNAME } from "@/components/common/AppLayout";
import { Field, PillSelect, PILL_SOLID } from "@/components/owner/property/ui";
import { useConfirm } from "@ui/components/common/ConfirmDialog";
import { useToast } from "@ui/hooks/use-toast";
import { apiRequest, parseApiError } from "@ui/lib/queryClient";
import {
  ALLOWED_SCREENSHOT_TYPES,
  MAX_SCREENSHOT_BYTES,
  uploadTicketScreenshot,
} from "@ui/lib/uploadTicketScreenshot";
import { cn } from "@ui/lib/utils";

const DASHBOARD_PATH = "/owner";
const MAX_DESCRIPTION = 4000;

export default function RequestFeaturePage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { confirm, dialog } = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);

  const [description, setDescription] = useState("");
  const [area, setArea] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [errors, setErrors] = useState<{
    description?: string;
    area?: string;
    screenshot?: string;
  }>({});
  const [sending, setSending] = useState(false);
  const dirty = !!(description.trim() || area || screenshot);

  const close = async () => {
    if (
      dirty &&
      !(await confirm({
        title: "Leave without sending?",
        description: "Your request hasn't been sent yet.",
        confirmLabel: "Leave",
        cancelLabel: "Keep editing",
        tone: "destructive",
      }))
    )
      return;
    navigate(DASHBOARD_PATH);
  };

  const pickScreenshot = (file: File | undefined) => {
    if (!file) return;
    const problem = !ALLOWED_SCREENSHOT_TYPES.includes(file.type)
      ? "Please pick a JPEG, PNG, or WebP image."
      : file.size > MAX_SCREENSHOT_BYTES
        ? "Image is larger than 8 MB. Please pick a smaller file."
        : undefined;
    setErrors((prev) => ({ ...prev, screenshot: problem }));
    if (!problem) setScreenshot(file);
  };

  const send = async () => {
    const next = {
      description: description.trim() ? undefined : "Tell us what you'd like to do",
      area: area ? undefined : "Pick an area",
    };
    setErrors(next);
    if (next.description || next.area) return;

    setSending(true);
    try {
      const screenshotUrl = screenshot ? await uploadTicketScreenshot(screenshot) : undefined;
      await apiRequest("POST", "/api/tickets", {
        category: "feature",
        subject: `Feature request: ${area}`,
        description: description.trim(),
        area,
        ...(screenshotUrl ? { screenshotUrl } : {}),
      });
      toast({ title: "Request sent", description: "Thanks, we've received your request." });
      navigate(DASHBOARD_PATH);
    } catch (err) {
      toast({
        title: "Couldn't send request",
        description: parseApiError(err, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={PAGE_CONTAINER_CLASSNAME}>
      {dialog}
      <div className="mx-auto w-full max-w-[1440px]">
        <div className="flex items-center justify-between">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <button type="button" onClick={() => void close()} className="hover:text-foreground">
              Dashboard
            </button>{" "}
            › <span className="text-foreground">Request a feature</span>
          </nav>
          <button
            type="button"
            aria-label="Close"
            onClick={() => void close()}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111618] text-[#F4F4F2] hover:bg-[#1C2325] focus-visible:outline-2 focus-visible:outline-[#A78C68]"
          >
            <X size={18} />
          </button>
        </div>

        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="mx-auto mt-10 flex w-full max-w-[525px] flex-col gap-6"
        >
          <header className="mb-4">
            <h1 className="text-2xl font-semibold text-foreground">Request a feature</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Tell us what would make the platform more useful for you.
            </p>
          </header>

          <Field label="What would you like to be able to do?" error={errors.description}>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={MAX_DESCRIPTION}
              rows={4}
              aria-invalid={!!errors.description || undefined}
              className={cn(
                "w-full resize-y rounded-2xl bg-[#111618] px-4 py-3 text-sm text-[#F4F4F2] outline-none focus:ring-2 focus:ring-[#A78C68]",
                errors.description && "ring-2 ring-red-500/70",
              )}
            />
          </Field>

          <Field label="Area" error={errors.area}>
            <PillSelect
              value={area}
              onChange={setArea}
              placeholder="Select an area"
              options={FEATURE_REQUEST_AREAS.map((a) => ({ value: a, label: a }))}
            />
          </Field>

          <div className="flex flex-col gap-1.5">
            <input
              ref={fileRef}
              type="file"
              accept={ALLOWED_SCREENSHOT_TYPES.join(",")}
              className="hidden"
              onChange={(e) => {
                pickScreenshot(e.target.files?.[0]);
                // Reset so the same file can be picked again after removal.
                e.target.value = "";
              }}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground hover:opacity-80"
              >
                <Plus size={16} className="shrink-0" />
                <span className="truncate">
                  {screenshot ? screenshot.name : "Attach a screenshot (optional)"}
                </span>
              </button>
              {screenshot ? (
                <button
                  type="button"
                  aria-label="Remove screenshot"
                  onClick={() => setScreenshot(null)}
                  className="shrink-0 rounded-full p-1 text-muted-foreground hover:text-foreground"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
            {errors.screenshot ? (
              <span className="text-xs text-red-600 dark:text-red-400">{errors.screenshot}</span>
            ) : null}
          </div>

          <p className="rounded-2xl bg-[#111618] px-4 py-3 text-xs leading-relaxed text-[#C9CCCE]">
            We read every request. You&apos;ll get a reply by email, and we&apos;ll let you know if
            it ships.
          </p>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void close()}
              className={cn(PILL_SOLID, "px-6 py-2.5")}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sending}
              className="flex-1 rounded-full bg-foreground py-2.5 text-sm font-semibold text-background transition hover:opacity-90 disabled:opacity-50"
            >
              {sending ? "Sending…" : "Send request"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
