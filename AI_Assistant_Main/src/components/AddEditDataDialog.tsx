// components/AddEditDataDialog.tsx
"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { Training } from "@prisma/client";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  createTrainingSchema,
  CreateTrainingSchema,
} from "@/lib/validation/training";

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

import { TrainingType } from "@prisma/client";

// React-Quill editor component
import QuillEditor from "@/components/QuillEditor";
import "quill/dist/quill.snow.css";

export interface AddEditDataDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  trainingToEdit?: Training;
  onSave: (training: Training, isNew: boolean) => void | Promise<void>;
}

export default function AddEditDataDialog({
  open,
  setOpen,
  trainingToEdit,
  onSave,
}: AddEditDataDialogProps) {
  const form = useForm<CreateTrainingSchema>({
    resolver: zodResolver(createTrainingSchema),
    defaultValues: {
      question: trainingToEdit?.question ?? "",
      type: (trainingToEdit?.type ?? "") as TrainingType,
      answer: trainingToEdit?.answer ?? "",
    },
  });

  const { control, handleSubmit, reset, formState } = form;

  // Reset form values (and Quill content) each time we open or switch edits
  useEffect(() => {
    if (!open) return;
    reset({
      question: trainingToEdit?.question ?? "",
      type: (trainingToEdit?.type ?? "") as TrainingType,
      answer: trainingToEdit?.answer ?? "",
    });
  }, [open, trainingToEdit, reset]);

  async function onSubmit(data: CreateTrainingSchema) {
    const url = trainingToEdit
      ? `/api/train/${trainingToEdit.id}`
      : "/api/train";
    const options: RequestInit = {
      method: trainingToEdit ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    };

    const promise = fetch(url, options);
    toast.promise(promise, {
      loading: trainingToEdit ? "Updating…" : "Creating…",
      error: "Failed to save. Please try again.",
    });

    try {
      const res = await promise;
      if (!res.ok) throw new Error(`Status ${res.status}`);
      const saved = (await res.json()) as Training;
      onSave(saved, !trainingToEdit);
      setOpen(false);
      if (!trainingToEdit) reset();
    } catch {
      // handled by toast
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        sizeClassName="sm:max-w-4xl"
        className="flex max-h-[90vh] flex-col overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>
            {trainingToEdit ? "Edit Training" : "Add Training"}
          </DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="flex flex-1 flex-col space-y-4 overflow-hidden"
          >
            {/* Title */}
            <FormField
              control={control}
              name="question"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>User Input</FormLabel>
                  <FormControl>
                    <Input placeholder="Enter input" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Type */}
            <FormField
              control={control}
              name="type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Type</FormLabel>
                  <FormControl>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select type…" />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.values(TrainingType).map((t) => (
                          <SelectItem key={t} value={t}>
                            {t}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Content */}
            <FormField
              control={control}
              name="answer"
              render={({ field }) => (
                <FormItem className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <FormLabel>Answer</FormLabel>
                  <FormControl className="min-h-0 flex-1 overflow-hidden">
                    <QuillEditor
                      className="h-full overflow-auto rounded-md border p-5 pb-8"
                      value={field.value ?? ""}
                      onChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {/* Footer */}
            <DialogFooter className="flex justify-between">
              <LoadingButton type="submit" loading={formState.isSubmitting}>
                {trainingToEdit ? "Update" : "Create"}
              </LoadingButton>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
