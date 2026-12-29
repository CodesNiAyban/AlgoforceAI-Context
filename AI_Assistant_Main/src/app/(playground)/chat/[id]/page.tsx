// app/(playground)/chat/[id]/page.tsx

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import prisma from "@/lib/db/prisma";
import { MessageCircle } from "lucide-react";
import { Metadata } from "next";
import Link from "next/link";
import ChatClient, { ChatMessage } from "../../components/chat/ChatClient";

interface ConversationId {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({
  params,
}: ConversationId): Promise<Metadata> {
  const { id } = await params;
  try {
    const conv = await prisma.conversation.findUnique({
      where: { id },
      select: { title: true },
    });
    if (!conv) return { title: "Conversation Not Found" };
    return { title: conv.title || `Chat ${id.slice(-4)}` };
  } catch {
    return { title: "Error Loading Conversation" };
  }
}

export default async function ChatPage({ params }: ConversationId) {
  const { id } = await params;

  // --- load conversation + messages from Prisma ---
  const conv = await prisma.conversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { timestamp: "asc" } } },
  });

  if (!conv) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Card className="w-full max-w-md">
          <CardHeader className="flex flex-col items-center space-y-4">
            <MessageCircle className="text-muted-foreground h-12 w-12" />
            <CardTitle>Conversation Not Found</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-center">
            <p className="text-muted-foreground text-sm">
              We couldn&apos;t locate the conversation you&apos;re looking for.
            </p>
            <Link href='/?model=gpt-4.1'>
              <Button variant="outline" className="mt-4 w-full cursor-pointer">
                Start a New Chat
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  // --- map Prisma messages into initialMessages, including timestamp ---
  const initialMessages: ChatMessage[] = conv.messages.map((m) => ({
    id: m.id,
    from: m.role === "assistant" ? "assistant" : "user",
    text: m.content,
    timestamp: m.timestamp.toISOString(),
  }));

  // ensure the model queryParam stays in the URL:
  const modelScript = `
    window.__CONVERSATION_MODEL = ${JSON.stringify(conv.model || "gpt-4.1")};
    (() => {
      const url = new URL(window.location.href);
      url.searchParams.set("model", window.__CONVERSATION_MODEL);
      history.replaceState(null, "", url);
    })();`;

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: modelScript }} />
      <div className="flex min-h-0 flex-1 flex-col">
        <ChatClient
          chatId={id}
          initialMessages={initialMessages}
          selectedModel={conv.model || "gpt-4.1"}
        />
      </div>
    </>
  );
}
