/* ------------------------------------------------------------------
   AddEditAccountDialog.tsx
------------------------------------------------------------------- */

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { toast } from "sonner";

import { createAccountSchema } from "@/lib/validation/account";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import LoadingButton from "@/components/ui/loading-button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { Account, Strategy } from "@prisma/client";
import { z } from "zod";

export interface AddEditAccountDialogProps {
  open: boolean;
  setOpen: (b: boolean) => void;
  accountToEdit?: Account;
  onSave: (saved: Account, isNew: boolean) => void;
}

export default function AddEditAccountDialog({
  open,
  setOpen,
  accountToEdit,
  onSave,
}: AddEditAccountDialogProps) {
  type FormValues = z.input<typeof createAccountSchema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(createAccountSchema),
    defaultValues: {
      binanceName: accountToEdit?.binanceName ?? "",
      redisName: accountToEdit?.redisName,
      dbName: accountToEdit?.dbName,
      strategy: (accountToEdit?.strategy ?? "None") as Strategy,
      leverage: accountToEdit?.leverage ?? 1,
      balance: accountToEdit?.balance ?? 0,
    },
  });

  const { control, handleSubmit, reset, formState } = form;

  /* reset on open / row switch */
  useEffect(() => {
    if (!open) return;
    reset({
      binanceName: accountToEdit?.binanceName ?? "",
      redisName: accountToEdit?.redisName,
      dbName: accountToEdit?.dbName,
      strategy: (accountToEdit?.strategy ?? "None") as Strategy,
      leverage: accountToEdit?.leverage ?? 1,
    });
  }, [open, accountToEdit, reset]);

  /* submit */
  const onSubmit: SubmitHandler<FormValues> = async (data) => {
    const url = accountToEdit
      ? `/api/accounts/${accountToEdit.id}`
      : "/api/accounts";
    const options: RequestInit = {
      method: accountToEdit ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    };

    const promise = fetch(url, options);
    toast.promise(promise, {
      loading: accountToEdit ? "Updating…" : "Creating…",
      error: "Failed to save. Please try again.",
    });

    try {
      const res = await promise;
      if (!res.ok) throw new Error(`Status ${res.status}`);
      const saved = (await res.json()) as Account;
      onSave(saved, !accountToEdit);
      setOpen(false);
      if (!accountToEdit) reset();
    } catch {
      /* toast covers error */
    }
  };

  /* -------------------------- render -------------------------- */
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        sizeClassName="sm:max-w-2xl"
        className="flex max-h-[90vh] flex-col overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>
            {accountToEdit ? "Edit Account" : "Add Account"}
          </DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="flex flex-1 flex-col space-y-4 overflow-y-auto pb-4"
          >
            {/* Binance name */}
            <FormField
              control={control}
              name="binanceName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Binance name</FormLabel>
                  <FormControl>
                    <Input placeholder="algoforce2" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Redis name */}
            <FormField
              control={control}
              name="redisName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Redis name</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="af2"
                      {...field}
                      value={field.value ?? ""}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* DB name */}
            <FormField
              control={control}
              name="dbName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>DB name</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="PRO"
                      {...field}
                      value={field.value ?? ""}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Strategy */}
            <FormField
              control={control}
              name="strategy"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Strategy</FormLabel>
                  <FormControl>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select…" />
                      </SelectTrigger>
                      <SelectContent>
                        {["Charm", "Janus", "Adem", "None"].map((s) => (
                          <SelectItem key={s} value={s}>
                            {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="leverage"
              render={({ field }) => (
                <FormItem className="col-span-1">
                  <FormLabel>Leverage</FormLabel>
                  <Input type="number" min={1} {...field} />
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* footer */}
            <DialogFooter className="justify-end">
              <LoadingButton loading={formState.isSubmitting}>
                {accountToEdit ? "Update" : "Create"}
              </LoadingButton>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
