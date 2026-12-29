'use client'

import React, { ReactNode, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'

interface EditConversationTitleDialogProps {
  conversationId: string
  currentTitle: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (newTitle: string) => void
  children?: ReactNode
}

export function EditConversationTitleDialog({
  conversationId,
  currentTitle,
  open,
  onOpenChange,
  onDone,
  children,
}: EditConversationTitleDialogProps) {
  const router = useRouter()
  const [title, setTitle] = useState(currentTitle)
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    setTitle(currentTitle)
  }, [currentTitle])

  const handleSave = async () => {
    if (!title.trim()) return
    setIsSaving(true)

    const updatePromise = fetch(
      `/api/conversations/${conversationId}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim() }),
      }
    ).then(async (res) => {
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        const msg =
          data && typeof data.error === 'string'
            ? data.error
            : 'Unknown error'
        throw new Error(msg)
      }
      return res.json() as Promise<{ id: string; title: string }>
    })

    toast.promise(updatePromise, {
      loading: 'Updating title...',
      success: 'Title updated',
      error: (err: Error) => `Failed: ${err.message}`,
    })

    try {
      const { title: newTitle } = await updatePromise
      onDone(newTitle)
      router.refresh()   // <— refresh data on the page
      onOpenChange(false)
    } catch {
      // error shown via toast
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {children && <DialogTrigger asChild>{children}</DialogTrigger>}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Conversation Title</DialogTitle>
        </DialogHeader>
        <div className="mt-2">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={isSaving}
            placeholder="New title"
          />
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={isSaving}>
              Cancel
            </Button>
          </DialogClose>
          <Button onClick={handleSave} disabled={isSaving}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
