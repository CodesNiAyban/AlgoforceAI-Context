import { Bot } from "lucide-react";
import { useState } from "react";
import AIChatBox from "./AIChatBox";
import { Button } from "./ui/button";

export default function AIChatButton() {
  const [chatBoxOpen, setChatBoxOpen] = useState(false);

  return (
    <>
      {/* only show the FAB when chatBoxOpen is false */}
      {!chatBoxOpen && (
        <div className="fixed right-4 bottom-4 z-40 sm:right-6 sm:bottom-6 md:right-8 md:bottom-8">
          <Button
            onClick={() => setChatBoxOpen(true)}
            className="focus:ring-primary flex items-center space-x-2 rounded-full p-3 shadow-lg hover:shadow-xl focus:ring-2 focus:ring-offset-2 cursor-pointer"
          >
            <Bot size={20} />
            <span className="hidden sm:inline">AI Chat</span>
          </Button>
        </div>
      )}

      {/* chat box handles its own open/close */}
      <AIChatBox open={chatBoxOpen} onClose={() => setChatBoxOpen(false)} />
    </>
  );
}
