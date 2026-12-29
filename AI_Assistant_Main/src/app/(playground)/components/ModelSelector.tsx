"use client";

import { PopoverProps } from "@radix-ui/react-popover";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface GPTVersion {
  id: string;
  name: string;
}

export function PresetSelector(props: PopoverProps) {
  const pathname = usePathname();

  const [mounted, setMounted] = useState(false);
  const [presets, setPresets] = useState<GPTVersion[]>([]);
  const [selectedPreset, setSelectedPreset] = useState<GPTVersion>();
  const [isUpdating, setIsUpdating] = useState(false);
  const [open, setOpen] = useState(false);

  // ROUTE MATCHERS — keep this dumb and robust
  const isRoot = pathname === "/";
  const isChat = pathname === "/chat" || pathname.startsWith("/chat/");
  const isOrderMessage =
    pathname === "/ordermessage" || pathname.startsWith("/ordermessage/");
  const isVisible = isRoot || isChat || isOrderMessage;

  // Only needed for /chat/:id (persisting model)
  const getConversationId = useCallback(() => {
    const m = pathname.match(/^\/chat\/([^/]+)/);
    return m?.[1];
  }, [pathname]);

  const getUrlModel = () => {
    if (typeof window === "undefined") return null;
    return new URL(window.location.href).searchParams.get("model");
  };

  const setModelInUrl = useCallback((modelId: string) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("model") !== modelId) {
      url.searchParams.set("model", modelId);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  const updateChatModel = useCallback(async (id: string, model: string) => {
    const res = await fetch(`/api/chat/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
    });
    if (!res.ok) throw new Error(await res.text());
  }, []);

  const fetchChatModel = useCallback(
    async (id: string): Promise<string | null> => {
      const res = await fetch(`/api/chat/${id}`);
      if (!res.ok) return null;
      const data = await res.json();
      return data.model ?? null;
    },
    [],
  );

  const fetchInitialModel = useCallback(async (): Promise<string> => {
    if (isChat) {
      const id = getConversationId();
      if (!id) return getUrlModel() ?? "gpt-4.1";
      return (await fetchChatModel(id)) ?? getUrlModel() ?? "gpt-4.1";
    }
    // / and /ordermessage* (impersonation irrelevant): prefer ?model
    return getUrlModel() ?? "gpt-4.1";
  }, [isChat, getConversationId, fetchChatModel]);

  const fetchPresets = useCallback(
    async (initialId?: string) => {
      const { fetchModels } = await import("@/app/actions/getOpenAIModels");
      const models = await fetchModels();
      let list: GPTVersion[] = models.map((m: { id: string }) => ({
        id: m.id,
        name: m.id,
      }));

      if (initialId && !list.some((p) => p.id === initialId)) {
        list = [{ id: initialId, name: initialId }, ...list];
      }

      setPresets(list);

      const toSelect =
        list.find((p) => p.id === initialId) ||
        list.find((p) => p.id === "gpt-4.1");

      if (toSelect) {
        setSelectedPreset(toSelect);
        setModelInUrl(toSelect.id);
      }
    },
    [setModelInUrl],
  );

  useEffect(() => {
    if (!isVisible) return;
    setMounted(true);
    (async () => {
      const modelId = await fetchInitialModel();
      setSelectedPreset({ id: modelId, name: modelId });
      setModelInUrl(modelId);
      await fetchPresets(modelId);
    })();
  }, [isVisible, fetchInitialModel, fetchPresets, setModelInUrl]);

  const handleSelect = async (preset: GPTVersion) => {
    setIsUpdating(true);
    setSelectedPreset(preset);
    try {
      setModelInUrl(preset.id);
      if (isChat) {
        const id = getConversationId();
        if (id) await updateChatModel(id, preset.id);
      }
    } finally {
      setIsUpdating(false);
    }
  };

  if (!isVisible || !mounted) return null;

  const gptPresets = presets.filter((p) => p.id.startsWith("gpt-"));
  const ftPresets = presets.filter((p) => p.id.startsWith("ft:"));

  return (
    <Popover open={open} onOpenChange={setOpen} {...props}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger
            asChild
            disabled={isUpdating}
            className="hover:bg-accent hover:text-accent-foreground cursor-pointer rounded-md transition-colors"
          >
            <Button
              variant="outline"
              role="combobox"
              aria-label="Load a preset..."
              aria-expanded={open}
              className="flex-1 justify-between truncate md:max-w-[200px] lg:max-w-[300px]"
            >
              {selectedPreset?.name ?? "Load a preset..."}
              {isUpdating ? (
                <Loader2 className="h-4 w-4 animate-spin opacity-50" />
              ) : (
                <ChevronsUpDown className="opacity-50" />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="start">
          Select model preset
        </TooltipContent>
      </Tooltip>

      <PopoverContent className="w-[300px] p-0">
        <Command>
          <CommandInput placeholder="Search presets..." disabled={isUpdating} />
          <CommandList>
            <CommandEmpty>No presets found.</CommandEmpty>

            {gptPresets.length > 0 && (
              <CommandGroup heading="GPT Models">
                {gptPresets.map((preset) => (
                  <CommandItem
                    key={preset.id}
                    onSelect={() => {
                      if (!isUpdating) {
                        setOpen(false);
                        handleSelect(preset);
                      }
                    }}
                    className="cursor-pointer"
                    disabled={isUpdating}
                  >
                    {preset.name}
                    <Check
                      className={
                        selectedPreset?.id === preset.id
                          ? "ml-auto opacity-100"
                          : "ml-auto opacity-0"
                      }
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {ftPresets.length > 0 && (
              <CommandGroup heading="Fine-tuned Models">
                {ftPresets.map((preset) => (
                  <CommandItem
                    key={preset.id}
                    onSelect={() => {
                      if (!isUpdating) {
                        setOpen(false);
                        handleSelect(preset);
                      }
                    }}
                    className="cursor-pointer"
                    disabled={isUpdating}
                  >
                    {preset.name}
                    <Check
                      className={
                        selectedPreset?.id === preset.id
                          ? "ml-auto opacity-100"
                          : "ml-auto opacity-0"
                      }
                    />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
