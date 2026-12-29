import { Metadata } from "next";
import ChatClient from "./components/chat/ChatClient";

export const metadata: Metadata = {
  title: "New Chat",
  icons: { icon: "/icon.ico" },
};

interface ConversationId {
  params: Promise<{ id: string }>;
}


export default async function Page({ params }: ConversationId) {
  const { id } = await params;              
  
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <ChatClient onNewChat={true} chatId={id}/>
    </div>
  );
}
